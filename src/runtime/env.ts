import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Loads a dotenv-style file without overriding variables already supplied by
 * the process/systemd EnvironmentFile. Values are never logged.
 */
export function loadEnvFile(
  path = resolve(process.cwd(), ".env"),
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice("export ".length).trim();
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (env[key] !== undefined) continue;
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
}

export function envFlag(env: NodeJS.ProcessEnv, key: string): boolean {
  const value = env[key]?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

export function envInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && Number.isInteger(value) && value >= 0
    ? value
    : fallback;
}

export function envIntegerWithUnsetFallback(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  explicitFallback: number,
): number {
  return env[key] === undefined
    ? fallback
    : envInteger(env, key, explicitFallback);
}

export function envIntegerWithBlankFallback(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  blankFallback: number,
): number {
  return env[key] !== undefined && !env[key]?.trim()
    ? blankFallback
    : envInteger(env, key, fallback);
}

export function envString(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: string,
): string {
  const value = env[key]?.trim();
  return value ? value : fallback;
}
