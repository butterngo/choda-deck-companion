import { readFileSync } from "node:fs";
import path from "node:path";
import { capture, checkFixtures, parseDenyList, type Shot } from "./capture.ts";

// TASK-3774 — CLI over capture.ts, run by node's own type stripping (no build):
//   pnpm --filter web capture -- --shots shots.json --out <USERPROFILE>\Pictures\Mavue\proof\<video>
//   pnpm --filter web capture:check -- --deny-file <path> [--files a,b,... | --repo]
// --files: comma-separated paths relative to the repo root (the files a change adds).
// The deny-list is read from the caller's file at check time and never stored here.

function args(argv: string[]): Map<string, string | true> {
  const out = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--" || !a.startsWith("--")) continue; // pnpm may pass the separator through
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      out.set(a.slice(2), next);
      i++;
    } else {
      out.set(a.slice(2), true);
    }
  }
  return out;
}

// `pnpm --filter web` runs in packages/web; resolve relative paths against
// where the caller typed the command.
const callerCwd = process.env.INIT_CWD ?? process.cwd();
const resolve = (p: string): string => path.resolve(callerCwd, p);

function need(opts: Map<string, string | true>, key: string): string {
  const v = opts.get(key);
  if (typeof v !== "string") throw new Error(`missing --${key} <value>`);
  return v;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const opts = args(rest);
  if (command === "capture") {
    const shots = JSON.parse(readFileSync(resolve(need(opts, "shots")), "utf8")) as Shot[];
    // CAPTURE_TEST_OUT_ROOT is the tests' temp root; unset, only the real proof root is allowed.
    const outRoot = process.env.CAPTURE_TEST_OUT_ROOT || undefined;
    const metas = await capture({ shots, outDir: resolve(need(opts, "out")), outRoot });
    metas.forEach((m, i) => console.log(`${shots[i].name}.png ${m.width}x${m.height} region ${JSON.stringify(m.region)}`));
  } else if (command === "check") {
    const deny = parseDenyList(readFileSync(resolve(need(opts, "deny-file")), "utf8"));
    const filesOpt = opts.get("files");
    const files = typeof filesOpt === "string" ? filesOpt.split(",").map((f) => f.trim()).filter((f) => f.length > 0) : undefined;
    const hits = checkFixtures(deny, { repo: opts.get("repo") === true, files });
    if (hits.length > 0) {
      for (const h of hits) console.error(`deny-list line ${h.entry} found in ${h.where}`);
      throw new Error(`${hits.length} deny-listed hit(s)`);
    }
    const scope = opts.get("repo") === true ? " across the repo" : files ? ` in the demo fixtures + ${files.length} file(s)` : " in the demo fixtures";
    console.log(`clean: ${deny.length} name(s) checked (whole-word)${scope}`);
  } else {
    throw new Error(`usage: cli.ts capture --shots <file> --out <dir> | check --deny-file <file> [--files a,b,... | --repo]`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
