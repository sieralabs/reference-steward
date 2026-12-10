import { glob, readFile } from "node:fs/promises";

const roots = ["tests", "scripts"];
const forbidden = [
  /pro-api\.coingecko\.com/i,
  /api\.coingecko\.com/i,
  /api\.mainnet-beta\.solana\.com/i,
  /api\.devnet\.solana\.com/i,
  /rpc\.solana\.com/i,
  /solana\.com\/rpc/i,
  /x-cg-pro-api-key/i,
  /COINGECKO_API_KEY\s*=/i,
];
const allowed = new Set([
  "tests/fixtures/watched-pools.json",
  "scripts/fixture-only-guard.ts",
]);

async function main(): Promise<void> {
  const files: string[] = [];
  for (const root of roots) {
    for await (const file of glob(`${root}/**/*.{ts,tsx,json,js,mjs}`))
      files.push(file);
  }
  const failures: string[] = [];
  for (const file of files) {
    if (allowed.has(file)) continue;
    const text = await readFile(file, "utf8");
    for (const pattern of forbidden) {
      if (pattern.test(text))
        failures.push(`${file}: forbidden live-provider pattern ${pattern}`);
    }
  }
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
    return;
  }
  console.log(`Fixture-only guard passed for ${files.length} files.`);
}

void main();
