#!/usr/bin/env node
import {
  createCliDependencies,
  CliDependencies,
  CliEnvironment,
  CliRuntimeOptions,
} from "./runtime";
import { loadEnvFile } from "../runtime/env";

export type { CliDependencies, CliRuntimeOptions } from "./runtime";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export interface CliResult {
  command?: string;
  exitCode: number;
  output: string;
  error?: string;
}

export interface CliReplayLike {
  ok?: boolean;
  same?: boolean;
  [key: string]: unknown;
}

export interface CliVerificationLike {
  verified?: boolean;
  [key: string]: unknown;
}

const USAGE = [
  "Usage: steward <command>",
  "",
  "Commands:",
  "  check                 Run one evaluation cycle",
  "  verify                Replay every stored bundle and verify evidence hashes",
  "  replay <bundle-id>    Recompute one bundle and compare deterministic fields",
  "  receipt <id>          Verify one receipt Memo against the finalized RPC transaction",
  "  fixtures              Print captured fixture bundles",
].join("\n");

const SECRET_ENV_PATTERN =
  /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|MNEMONIC|PRIVATE|AUTH)/i;

/**
 * Redacts runtime credentials and provider URLs from diagnostics. Successful
 * command payloads are produced by the services and never include secrets;
 * this helper is applied to errors and operational check/replay output.
 */
export function sanitizeText(
  text: string,
  env: CliEnvironment = process.env,
): string {
  let result = text;
  for (const [key, value] of Object.entries(env)) {
    if (!value || value.length < 6 || !SECRET_ENV_PATTERN.test(key)) continue;
    result = result.split(value).join("[redacted]");
  }
  result = result.replace(/https?:\/\/[^\s"'`]+/gi, "[redacted-url]");
  result = result.replace(
    /((?:api[-_]?key|token|secret|password|authorization)\s*[=:]\s*)[^\s&,;]+/gi,
    "$1[redacted]",
  );
  return result;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function format(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function failure(
  command: string | undefined,
  exitCode: number,
  message: string,
): CliResult {
  return { command, exitCode, output: "", error: message };
}

function reportIsOk(value: unknown): boolean {
  if (value && typeof value === "object" && "ok" in value) {
    return Boolean((value as { ok?: unknown }).ok);
  }
  return true;
}

function replayIsOk(value: CliReplayLike): boolean {
  if (typeof value.ok === "boolean") return value.ok;
  return value.same === true;
}

function receiptIsVerified(value: CliVerificationLike): boolean {
  return value.verified === true;
}

/**
 * Runs one CLI command without touching process globals. Every operational
 * failure becomes a nonzero exit code and a sanitized error string.
 */
export async function runCli(
  args: string[],
  deps: CliDependencies,
): Promise<CliResult> {
  const [command, value] = args;
  const env = deps.env ?? process.env;

  if (!command)
    return failure(undefined, 2, `${USAGE}\n\nNo command supplied.`);
  if (command === "help" || command === "--help" || command === "-h") {
    return { command: "help", exitCode: 0, output: USAGE };
  }

  if (command === "check") {
    try {
      const report = await deps.check();
      const ok = reportIsOk(report);
      return {
        command,
        exitCode: ok ? 0 : 1,
        output: sanitizeText(format({ command, ok, result: report }), env),
      };
    } catch (error) {
      return failure(command, 1, sanitizeText(errorMessage(error), env));
    }
  }

  if (command === "verify") {
    try {
      const report = await deps.verify();
      const ok = reportIsOk(report);
      return {
        command,
        exitCode: ok ? 0 : 1,
        output: sanitizeText(format({ command, ok, result: report }), env),
      };
    } catch (error) {
      return failure(command, 1, sanitizeText(errorMessage(error), env));
    }
  }

  if (command === "replay") {
    if (!value)
      return failure(command, 2, `${USAGE}\n\nreplay requires a bundle id.`);
    try {
      const result = deps.replay.replay(value) as unknown as CliReplayLike;
      const ok = replayIsOk(result);
      return {
        command,
        exitCode: ok ? 0 : 1,
        output: sanitizeText(format({ command, ok, result }), env),
      };
    } catch (error) {
      return failure(command, 1, sanitizeText(errorMessage(error), env));
    }
  }

  if (command === "receipt") {
    if (!value)
      return failure(command, 2, `${USAGE}\n\nreceipt requires a receipt id.`);
    try {
      const receipt = deps.store.getReceipt(value);
      if (!receipt) {
        return {
          command,
          exitCode: 1,
          output: format({
            command,
            ok: false,
            receiptId: value,
            error: "receipt-not-found",
          }),
        };
      }
      const result = (await deps.memo.verify(
        receipt,
      )) as unknown as CliVerificationLike;
      const ok = receiptIsVerified(result);
      return {
        command,
        exitCode: ok ? 0 : 1,
        output: format({ command, ok, receiptId: value, result }),
      };
    } catch (error) {
      return failure(command, 1, sanitizeText(errorMessage(error), env));
    }
  }

  if (command === "fixtures") {
    try {
      const fixtures = await deps.captureFixtures();
      return {
        command,
        exitCode: 0,
        output: sanitizeText(format({ command, ok: true, fixtures }), env),
      };
    } catch (error) {
      return failure(command, 1, sanitizeText(errorMessage(error), env));
    }
  }

  return failure(command, 2, `${USAGE}\n\nUnknown command: ${command}`);
}

export const processIo: CliIo = {
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`),
};

export async function runCliMain(
  argv: string[],
  deps: CliDependencies,
  io: CliIo = processIo,
): Promise<number> {
  const result = await runCli(argv, deps);
  if (result.output) io.stdout(result.output);
  if (result.error) io.stderr(result.error);
  return result.exitCode;
}

/** Builds runtime dependencies from the environment and runs the command. */
export async function main(
  argv: string[] = process.argv.slice(2),
  options: CliRuntimeOptions = {},
): Promise<number> {
  const env = options.env ?? process.env;
  try {
    if (!options.env) loadEnvFile(undefined, env as NodeJS.ProcessEnv);
    const deps = await createCliDependencies({ ...options, env });
    return await runCliMain(argv, deps);
  } catch (error) {
    process.stderr.write(`${sanitizeText(errorMessage(error), env)}\n`);
    return 1;
  }
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const normalized = entry.replace(/\\/g, "/");
  return (
    /\/src\/cli\/steward\.(ts|js)$/.test(normalized) ||
    /\/dist\/cli\/steward\.js$/.test(normalized)
  );
}

if (isDirectExecution()) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
