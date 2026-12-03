// Settings → Improve workspace picker, 2026-12-03. The native <select> showed
// only `w.label`, and with 45 workspaces — 8 of them "BE", 8 "FE", 8 "Main" —
// the user could not tell them apart. Each option now reads
// `<projectId> · <label>` with the cwd as a muted second line, and a text input
// filters by project, label, id or cwd (case-insensitive substring).
//
// Project ids, not names: GET /projects is only wired into the meetings feature,
// and ids ("pim", "wms") are what the user types and are shorter than the names.
// No "improve loop on / not set up" grouping: the only signal is GET
// /improve/<ws> returning `config: null`, one request per workspace. The
// selected workspace is listed first instead.
//
// ARIA combobox pattern: the input owns focus and points at the active option
// via aria-activedescendant; ↑/↓ move, Enter picks, Escape closes.

import { useId, useState } from "react";
import type { Workspace } from "../../../shared/api/workspaces";

export function workspaceTitle(w: Workspace): string {
  return `${w.projectId} · ${w.label}`;
}

export function filterWorkspaces(workspaces: Workspace[], query: string): Workspace[] {
  const q = query.trim().toLowerCase();
  if (q === "") return workspaces;
  return workspaces.filter((w) =>
    [w.projectId, w.label, w.id, w.cwd].some((s) => s.toLowerCase().includes(q)),
  );
}

export function WorkspacePicker({
  workspaces,
  selectedId,
  onPick,
}: {
  workspaces: Workspace[];
  selectedId: string;
  onPick: (id: string) => void;
}): React.JSX.Element {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const selected = workspaces.find((w) => w.id === selectedId) ?? null;
  const ordered = selected ? [selected, ...workspaces.filter((w) => w.id !== selectedId)] : workspaces;
  const shown = filterWorkspaces(ordered, query);
  const activeIdx = Math.min(active, Math.max(shown.length - 1, 0));
  const optionId = (i: number): string => `${listId}-opt-${i}`;

  function openList(): void {
    if (open) return;
    setOpen(true);
    setQuery("");
    setActive(0);
  }

  function close(): void {
    setOpen(false);
    setQuery("");
  }

  function choose(w: Workspace): void {
    close();
    if (w.id !== selectedId) onPick(w.id);
  }

  function move(to: number): void {
    setActive(to);
    document.getElementById(optionId(to))?.scrollIntoView?.({ block: "nearest" });
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) return openList();
      if (shown.length > 0) move(Math.min(activeIdx + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return openList();
      if (shown.length > 0) move(Math.max(activeIdx - 1, 0));
    } else if (e.key === "Enter") {
      if (!open) return;
      e.preventDefault();
      const w = shown[activeIdx];
      if (w) choose(w);
    } else if (e.key === "Escape") {
      if (!open) return;
      e.preventDefault();
      close();
    }
  }

  return (
    <div className="relative min-w-0 flex-1 sm:w-96 sm:flex-none">
      <input
        type="text"
        role="combobox"
        data-testid="improve-workspace"
        aria-label="Workspace"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && shown.length > 0 ? optionId(activeIdx) : undefined}
        placeholder="type to search: pim, wms, companion…"
        value={open ? query : selected ? workspaceTitle(selected) : ""}
        onFocus={openList}
        onClick={openList}
        onBlur={close}
        onChange={(e) => {
          setOpen(true);
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        className="w-full rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-sm text-zinc-800 dark:text-zinc-100"
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Workspaces"
          className="absolute left-0 right-0 z-20 mt-1 max-h-72 overflow-auto rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 py-1 shadow-lg"
        >
          {shown.length === 0 && (
            <li className="px-3 py-2 text-sm text-zinc-500" data-testid="improve-workspace-none">
              No workspace matches “{query}”.
            </li>
          )}
          {shown.map((w, i) => (
            <li
              key={w.id}
              id={optionId(i)}
              role="option"
              aria-selected={w.id === selectedId}
              data-testid="improve-workspace-option"
              data-ws={w.id}
              // mousedown, not click: the input's blur would close the list first.
              onMouseDown={(e) => {
                e.preventDefault();
                choose(w);
              }}
              onMouseMove={() => i !== activeIdx && setActive(i)}
              className={`flex cursor-pointer flex-col px-3 py-1.5 text-sm ${
                i === activeIdx ? "bg-zinc-100 dark:bg-zinc-800" : ""
              }`}
            >
              <span className="flex items-center gap-1.5 text-zinc-800 dark:text-zinc-100">
                {w.id === selectedId && <i className="ti ti-check text-xs" aria-hidden="true" />}
                {workspaceTitle(w)}
              </span>
              <span className="truncate text-xs text-zinc-500" title={w.cwd}>
                {w.cwd}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
