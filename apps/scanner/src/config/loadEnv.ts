import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Railway injects real env vars directly, so this is a local-dev-only
// convenience — no dependency on dotenv, just a KEY=VALUE reader for the
// repo-root .env file. No-op (and safe) if the file doesn't exist.
export function loadEnv(path = resolve(import.meta.dirname, "../../../../.env")): void {
  if (!existsSync(path)) return;

  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;

    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}
