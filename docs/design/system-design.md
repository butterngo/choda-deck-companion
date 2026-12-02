# Choda Companion — System Design

Status: **proposed** (2026-12-02) · Owner: Butter · Supersedes the three-pillar scope of
`feature-companion-cockpit` (choda-deck `docs/knowledge/`).
Proposal with mockup: https://claude.ai/artifact/4HGRdY7Ww8iXrihnxWgbPB

## 1. Purpose and scope

The companion is Butter's desktop cockpit over the local choda-deck database. It answers
five daily questions, one screen each:

| Screen | Question it answers |
|---|---|
| Today | What is on today, and where did I stop? |
| Decide | What is waiting on me to decide (inbox items, conversations, PRs ready)? |
| Runs | What are my agents running, and what is halted or finished? |
| Capture | Send a screenshot / page / region from the browser into choda. |
| Meetings | Record a meeting, transcribe it, save a reviewed note. |

Two configuration screens sit in the footer: **Secrets** (write credential files used by the
`api-call` skill) and **Improve** (the improve loop's config, scorecards and proposals).

Out of scope, removed in this redesign: Knowledge, Graph, Search, Vault, Docker, Workspace
(docs tree, setup, symbols, terminal), Assistant, Activity, and the Sync screen. The knowledge
layer itself (MCP tools, `docs/knowledge/`) is unaffected; only its companion screens go.

## 2. Context

```mermaid
flowchart LR
  user((Butter))
  ext[Chrome extension]
  subgraph laptop[Laptop]
    subgraph shell[Electron shell — choda-deck-companion]
      main[main process<br/>secrets · recorder · theme · updater]
      web[Web app<br/>React + react-query]
    end
    adapter[Companion adapter<br/>choda-deck src/adapters/companion<br/>127.0.0.1 only]
    mcp[choda-tasks MCP server<br/>stdio, CHODA_BACKEND=sync]
    db[(SQLite<br/>data/database/choda-deck.db)]
    files[(Artifacts dir<br/>meetings · capture · improve)]
  end
  remote[mcp.choda.dev]
  user --> web
  user --> ext
  ext -- "POST /capture (bridge token)" --> adapter
  web -- "/api/* (single base)" --> adapter
  main -- spawns + supervises --> adapter
  adapter --> db
  adapter --> files
  mcp --> db
  mcp <-- "sync loop" --> remote
```

The adapter never talks to the remote and holds no OAuth credential. Laptop ↔ remote is the
MCP process's sync loop (ADR-030); the companion only reads its heartbeat.

## 3. Processes and lifecycle

| Process | Code | Started by | Notes |
|---|---|---|---|
| Electron main | `electron/main.cjs` | user / login item | Owns the window, IPC (secrets, theme, display-media for meeting audio), auto-update. |
| Adapter | `dist/companion-server.cjs` (built from choda-deck) | Electron main via `adapter-launcher.cjs` | Binds `127.0.0.1` on an OS-assigned port (`CHODA_COMPANION_PORT=0`), prints `[companion] listening on …`, main reads the port. Boot timeout 8 s. |
| Web app | `packages/web` (Vite build) | loaded by the window | Served by `static-proxy-server.cjs`, which proxies `/api/*` to the adapter port. |
| Chrome extension | `choda-deck/extension` | browser | Pairs with the adapter through `<dataDir>/bridge-token.txt`. |

Two adapter instances run side by side, from different bundles:

| Instance | Bundle | Port | Client |
|---|---|---|---|
| Electron child | vendored `resources/adapter/companion-server.cjs` | ephemeral | the web app |
| Task Scheduler `ChodaCompanionServer` | source-tree `choda-deck/dist/companion-server.cjs` | fixed `7338` | the Chrome extension (`extension/popup.js` defaults to `http://127.0.0.1:7338`) |

Both stay. The `/healthz` manifest (§7) says which bundle answered. The adapter no longer
spawns any child process (the assistant child is removed).

## 4. Adapter architecture

### 4.1 Layers

```
src/adapters/companion/
  index.ts            entry: build services, start server, print listen line
  server.ts           http server + router (target < 150 lines)
  registry.ts         the list of modules; the only file that imports modules
  shared/             body parsing, errors, token check, atomic file, service factory, health
  modules/
    today/  decide/  runs/  capture/  meetings/  secrets/  improve/  status/
```

Rules:

- A module imports from `shared/` and `src/core` only. **Never from another module.**
- Only `registry.ts` imports modules. Adding a feature = one folder + one line in the registry.
- Business rules live in `src/core`; a module translates HTTP ↔ core calls and nothing else.
- Zero MCP edits (gotcha `companion-adapter-must-add-zero-mcp-edits`) still holds.

### 4.2 Module contract

```ts
export interface RouteDef {
  /** Stable id, e.g. 'runs.list'. Published in the route manifest. */
  id: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Path pattern with :params, matched against the RAW url (no normalisation). */
  pattern: string
  /** 'write' routes require the bridge token and receive the writable service. */
  access: 'read' | 'write'
  /** Max request body in bytes; default 256 KB. Capture and meeting chunks raise it. */
  maxBody?: number
  handler: (ctx: RouteContext) => Promise<void>
}

export interface CompanionModule {
  id: string
  routes: RouteDef[]
  /** Optional background work (e.g. monitor alerts), started after listen, stopped on close. */
  start?: (deps: ModuleDeps) => () => void
}

export interface RouteContext {
  req: IncomingMessage
  res: ServerResponse
  params: Record<string, string>
  query: URLSearchParams
  svc: ReadServices | WriteServices   // by access
  deps: ModuleDeps                    // dataDir, artifactsDir, clock, gh runner, logger
}
```

### 4.3 Request flow

1. `server.ts` rejects any non-loopback peer.
2. Router finds the first `RouteDef` whose method + pattern match the raw URL. No match → `404 { error: 'route-not-found', path }`.
3. `access: 'write'` → constant-time compare of the bridge token; mismatch → `401`.
4. Body read with the route's `maxBody`; over the cap → `413`.
5. Handler runs with the read-only or writable service. Thrown `HttpError` → its status + `{ error, message }`; anything else → `500` and a log line.

Read routes use the read-only SQLite connection; write routes use the writable service. The
split is the same one `feature-companion-cockpit` set; the router now enforces it instead of
each handler.

### 4.4 Module catalogue

| Module | Responsibility | Main routes (illustrative; exact table is generated from the registry) | Writes |
|---|---|---|---|
| `status` | liveness, version, sync dot | `GET /healthz`, `GET /sync/health` | — |
| `today` | daily report, focus, attention | `GET /daily-report`, `GET /attention` | — |
| `decide` | pending inbox, conversations awaiting Butter | `GET /inbox/pending`, `POST /inbox/:id/*`, `GET /conversations/:id`, `POST /conversations/:id/decide`, `POST /conversations/:id/signoff`, `GET /tasks/:id` | inbox, conversation turns |
| `runs` | autopilot / backlog runs, agents, processes, deploy checks, AC review, commit diff | `GET /runs`, `GET/POST /runs/:goal/deploy-checks`, `GET /agents`, `GET /processes`, `POST /tasks/ac-review` | deploy checks, AC review notes |
| `capture` | extension + in-app capture into inbox/conversation | `POST /capture`, `GET /artifacts/capture/*` | inbox / conversation + artifact files |
| `meetings` | chunked recording upload, finalize, transcribe, note save | `POST /meetings/:id/chunk`, `POST /meetings/:id/finalize`, `POST /meetings/:id/transcribe`, `PATCH /meetings/:id`, `DELETE /meetings/:id[/audio]`, `GET /meetings` | meeting files |
| `secrets` | copy a secret to the clipboard without exposing it to the page | `POST /secrets/copy` | — (file writes are Electron IPC, §6) |
| `improve` | improve loop config, runs, proposals, screenshots | `GET /improve/:ws`, `PUT /improve/:ws/config`, `POST /improve/:ws/run`, `POST /improve/:ws/proposals/:id/{approve,reject}` | config file, inbox |

`monitor-alerts` (halted-run reminders) becomes `runs.start()`.

## 5. Web architecture

```
packages/web/src/
  app/          router, layout (rail + main + DetailPanel + StatusBar), query client
  shared/       api fetch wrapper, state components (Empty/Error/Skeleton), DetailPanel,
                StatusBar, route-manifest check
  features/
    today/  decide/  runs/  capture/  meetings/  secrets/  improve/
      View.tsx  components/  hooks/  api.ts  routes.ts (route ids this feature needs)
```

- Same import rule as the adapter: a feature imports `shared/` only.
- Routes: `/today` (default), `/decide`, `/runs`, `/capture`, `/meetings`, `/settings/secrets`,
  `/settings/improve`. Unknown paths redirect to `/today`.
- `DetailPanel` renders a task or a conversation from any screen (`?panel=task:TASK-1` in the
  hash), replacing the `tasks/:id` and `conversations` routes.
- Data: react-query. Polling only where the data moves: Runs 15 s, Decide 30 s, status 30 s.
  Today refetches on focus.
- Every screen renders three states — empty, capability gap, failure (gotcha
  `a-companion-view-has-three-states-not-two-empty-capability-gap-failure`) — and honest liveness.
- Exactly one API base, `/api` (guard test `single-api.test.ts` stays).

## 6. Electron shell

IPC surface after the redesign (unchanged except removals):

| Channel | Purpose |
|---|---|
| `choda:list-secret-files`, `choda:list-secrets`, `choda:copy-secret`, `choda:reveal-secret`, `choda:save-secret`, `choda:delete-secret` | Secrets screen (files under `<cwd>/sensitive_information/`, never in SQLite) |
| `choda:set-theme` | theme |
| display-media handler | system-audio track for meeting recording |

`open-folder`, `open-html` stay only if a kept screen still uses them; otherwise removed in phase 1.

## 7. Contracts and versioning

The adapter is built in choda-deck and vendored into the companion installer, so the two can
drift. Two past incidents came from that drift (a new route invisible in the shipped app; an old
adapter wiping knowledge vectors on boot, INBOX-2665). Controls:

1. **Route manifest.** `GET /healthz` → `{ ok, commit, builtAt, routes: string[] }`, the ids from the registry.
2. **Required routes.** Each web feature exports the route ids it calls. On boot the app compares
   them with the manifest; a missing id shows a named banner ("adapter is older than this app:
   missing runs.list") and that screen renders its capability-gap state.
3. **Vendor guard.** `scripts/vendor-adapter.mjs` refuses a dirty or stale bundle and writes
   `electron/vendor/PROVENANCE.json` (`commit`, `builtAt`, `routes`). Release preflight checks it.
4. **No boot-time side effects on shared state.** The adapter's boot does schema reads only; it never
   migrates or rewrites tables the MCP server owns.

## 8. Data

| Data | Where | Owner |
|---|---|---|
| Tasks, inbox, conversations, sessions | SQLite `choda-deck.db` | choda-deck core (MCP + adapter write through the same services) |
| Meeting audio, transcripts, notes | `<artifactsDir>/meetings/<id>/` | `meetings` module |
| Capture artifacts | `<artifactsDir>/capture/…` | `capture` module |
| Improve config | `<workspace>/.choda/improve.json` | `improve` module |
| Improve scorecards, runs, screenshots | `<artifactsDir>/improve/<ws>/` | `improve` module |
| Secrets | `<workspace cwd>/sensitive_information/*.token|*.cookie` | Electron main |
| Bridge token | `<dataDir>/bridge-token.txt` | adapter |

Only SQLite rows sync to the remote (through the MCP process). Artifact files and secrets never sync.

## 9. Packaging

Vendored into `electron/vendor/` and shipped under `resources/adapter/`:

- keep: `companion-server.cjs`, `better-sqlite3`, `sqlite-vec` (§14)
- remove: embedding model (109 MB), `@huggingface/transformers`, `onnxruntime-node`, `sharp`,
  `assistant-server.cjs`, `node-pty`

Target: installer 211 MB → about 90 MB (measured after phase 1).

## 10. Cross-cutting

- **Security.** Loopback bind only; write routes token-gated; path params matched on the raw URL
  and resolved with `safeResolve` against a fixed root; secrets never reach the DOM except through
  an explicit reveal.
- **Errors.** One JSON error shape `{ error, message }`; write actions surface the real result or
  error (gotcha `companion-write-actions-must-confirm-surface-result-or-error-never-silent`).
- **Observability.** One stderr log line per 5xx with route id and duration; the Electron main
  keeps the last 500 lines for the About screen.
- **Performance.** `GET /runs` is the hot path (git spawn per ref was 97% of its time); keep the
  scan cache and measure LCP of `/runs` in the improve loop.

## 11. Improve loop

- Pages: `/#/today`, `/#/decide`, `/#/runs`. Flow: open Decide → approve an item → it leaves the list.
- Trigger: Butter presses **Run now** after a companion release. No scheduled task and no
  headless schedule (there is no `ChodaImproveLoop` task today, and work loops stay in an open
  session). The Improve screen shows "UI changed since last run" when the installed version is
  newer than the last scored run, so the prompt to run comes from the release, not a timer.
- Deterministic measure always runs; the agent evaluator runs only on pages whose screenshot changed.
- At most three criteria per page; proposals capped by `maxProposals`.

## 12. Testing

| Layer | What | Tool |
|---|---|---|
| Adapter router | match, 404, 401 on write without token, 413, error shape | vitest |
| Adapter modules | each route against a temp SQLite + temp artifacts dir | vitest |
| Registry | every module's route ids unique; manifest equals registry | vitest |
| Web features | views with a mocked API, three states each | vitest + testing-library |
| Contract | each feature's required ids ⊂ adapter manifest (built from both repos in CI) | vitest |
| Packaging | packaged adapter boots, `/healthz` manifest matches `PROVENANCE.json` | release preflight |
| E2E | Today / Decide / Runs render against a live adapter | Playwright (improve loop) |

## 13. Migration

Remove first, restructure second. Each phase is a release that leaves the app working.

1. Remove the cut features (web + adapter + vendor) and fold task/conversation detail into a panel.
2. Adapter: router + registry; move kept features into `modules/`; route manifest in `/healthz`.
3. Web: feature folders, split `api.ts`, new navigation, `DetailPanel`, manifest check.
4. Packaging: vendor guard + `PROVENANCE.json`.
5. Improve: retarget, "changed since last run" prompt, trim criteria.
6. Record: ADR superseding the cockpit scope; archive tasks for removed features.

## 14. Open questions

- `open-folder` / `open-html` IPC: still used by a kept screen? (answered while doing phase 1)
- Could the extension pair with the Electron adapter instead, so the Task Scheduler instance can go?
  Out of scope for this redesign.

Resolved while planning (2026-12-02):
- `sqlite-vec` **stays vendored**. Core services load it at boot and it is a few MB; removing it
  means changing `src/core`, which buys nothing for this redesign.
