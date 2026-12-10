import { createCliDependencies } from "../src/cli/runtime";

/**
 * Deterministic delivery gate. This opens an isolated fixture store, seeds a
 * real evidence bundle, and runs ReplayService against the stored decision.
 * A stub hash or an empty store must never make this check pass.
 */
async function main(): Promise<void> {
  const deps = await createCliDependencies({ mode: "fixture" });
  try {
    const report = await deps.verify();
    const deterministic = report.ok && report.checked > 0;
    console.log(
      JSON.stringify(
        {
          deterministic,
          mode: report.mode,
          checked: report.checked,
          failures: report.failures,
          bundles: report.results.map((result) => ({
            bundleId: result.bundleId,
            status: result.status,
            evidenceHash: result.evidenceHash,
          })),
        },
        null,
        2,
      ),
    );
    if (!deterministic) process.exitCode = 1;
  } finally {
    deps.store.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
