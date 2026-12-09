import { spawn } from "node:child_process";

const command = process.env.APP_START_COMMAND;
if (!command) {
  console.log(
    "APP_START_COMMAND is unset; run `pnpm test:e2e` to exercise the fixture server, or set APP_START_COMMAND for the product app.",
  );
  process.exit(0);
}
const child = spawn(command, {
  shell: true,
  stdio: "inherit",
  env: { ...process.env, PROVIDER_NETWORK_DISABLED: "1" },
});
child.on("exit", (code) => process.exit(code ?? 1));
