// The Secrets screen's calls. They go to the packaged app's preload bridge
// (`window.choda`), never to the adapter.

export interface SecretEntry {
  workspaceId: string;
  workspaceLabel: string;
  file: string;
  /** "" for a single-value file. */
  key: string;
}

export interface WorkspaceFiles {
  workspaceId: string;
  workspaceLabel: string;
  files: string[];
}

export interface SecretsBridge {
  listSecretFiles: () => Promise<{ ok: boolean; reason?: string; workspaces?: WorkspaceFiles[] }>;
  listSecrets: (
    workspaceId: string
  ) => Promise<{ ok: boolean; reason?: string; entries?: SecretEntry[] }>;
  copySecret: (
    workspaceId: string,
    file: string,
    key: string
  ) => Promise<{ ok: boolean; reason?: string; clearsInSeconds?: number }>;
  revealSecret: (
    workspaceId: string,
    file: string,
    key: string
  ) => Promise<{ ok: boolean; reason?: string; value?: string }>;
  saveSecret: (
    workspaceId: string,
    file: string,
    kind: "token" | "cookie",
    value: string
  ) => Promise<{ ok: boolean; reason?: string }>;
  deleteSecret: (workspaceId: string, file: string) => Promise<{ ok: boolean; reason?: string }>;
}

/** The packaged app's bridge; absent in the browser shell. */
export function bridge(): SecretsBridge | null {
  const w = window as unknown as { choda?: Partial<SecretsBridge> };
  const c = w.choda;
  return typeof c?.listSecretFiles === "function" &&
    typeof c.listSecrets === "function" &&
    typeof c.copySecret === "function" &&
    typeof c.revealSecret === "function" &&
    typeof c.saveSecret === "function" &&
    typeof c.deleteSecret === "function"
    ? (c as SecretsBridge)
    : null;
}
