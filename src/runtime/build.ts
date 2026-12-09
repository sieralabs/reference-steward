import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function run(args: string[]): void {
  const result = spawnSync(pnpm, args, { stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(["-r", "--if-present", "run", "build"]);

// The product ships a Next.js App Router console. The recursive workspace build
// already runs `frontend build`; this explicit layout check still fails loudly
// during delivery instead of silently producing an API-only artifact.
const layoutCandidates = [
  "layout.tsx",
  "layout.ts",
  "layout.jsx",
  "layout.js",
].map((name) => resolve(process.cwd(), "frontend", "app", name));
if (!layoutCandidates.some((path) => existsSync(path))) {
  console.error(
    "[build] frontend/app/layout.* is missing; refusing to build without the console.",
  );
  process.exit(1);
}
