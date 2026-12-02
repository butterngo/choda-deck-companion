import { describe, it, expect } from "vitest";
import { APP_VERSION, isNewerVersion } from "../app-version";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const rootPkg = JSON.parse(readFileSync(resolve(here, "../../../../../../package.json"), "utf8")) as {
  version: string;
};

describe("app version (TASK-3599)", () => {
  it("is the root package.json version, injected by vite's define", () => {
    expect(APP_VERSION).toBe(rootPkg.version);
  });

  it("isNewerVersion compares x.y.z numerically and is false when either side is unknown", () => {
    expect(isNewerVersion("0.24.0", "0.23.0")).toBe(true);
    expect(isNewerVersion("0.10.0", "0.9.9")).toBe(true);
    expect(isNewerVersion("0.24.0", "0.24.0")).toBe(false);
    expect(isNewerVersion("0.23.0", "0.24.0")).toBe(false);
    expect(isNewerVersion("0.24.0", null)).toBe(false);
    expect(isNewerVersion(null, "0.23.0")).toBe(false);
    expect(isNewerVersion("dev", "0.23.0")).toBe(false);
  });
});
