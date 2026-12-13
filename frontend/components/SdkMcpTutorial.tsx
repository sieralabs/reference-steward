import { Package, Plug, ShieldCheck, Terminal } from "lucide-react";
import { BrandTile } from "./LandingSections";
import { CopyButton } from "./ui";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";

const REPOSITORY_BUILD_COMMANDS = [
  "git clone https://github.com/sieralabs/reference-steward.git",
  "cd reference-steward",
  "pnpm install --frozen-lockfile",
  "pnpm --filter @sieralabssteward/sdk build",
  "pnpm --filter @sieralabssteward/mcp build",
].join("\n");

const NPM_INSTALL_COMMAND = "npm install @sieralabssteward/sdk";

const LOCAL_APPLICATION_INSTALL_COMMANDS = [
  "cd /path/to/your-application",
  "npm install /path/to/reference-steward/packages/sdk",
].join("\n");

const QUICKSTART_CODE = [
  'import { ReferenceStewardClient } from "@sieralabssteward/sdk";',
  "",
  "const client = new ReferenceStewardClient({",
  '  baseUrl: "https://steward.sieralabs.com",',
  "});",
  "",
  "const health = await client.health();",
  "console.log(",
  '  `${health.status}: ${health.counts?.policies ?? "unknown"} policies`,',
  ");",
  "",
  "const feeds = await client.listFeeds();",
  'const policy = feeds.find((feed) => feed.id === "wsol-usdc") ?? feeds[0];',
  "if (!policy) {",
  '  throw new Error("No feed policies are available");',
  "}",
  "",
  "const revision = await client.getFeed(policy.id);",
  "console.log(",
  '  `${revision.policyId}: ${revision.status}, price ${revision.priceUsd ?? "unavailable"}`,',
  ");",
  "",
  "const receipt = await client.latestReceipt(policy.id);",
  "console.log(`receipt ${receipt.id}: memo ${receipt.memoStatus}`);",
].join("\n");

const SIMULATOR_CODE = [
  'import { ReferenceStewardClient } from "@sieralabssteward/sdk";',
  "",
  "const client = new ReferenceStewardClient();",
  "const policy = await client",
  "  .listFeeds()",
  '  .then((feeds) => feeds.find((feed) => feed.id === "wsol-usdc"));',
  "",
  'if (!policy) throw new Error("wsol-usdc policy not found");',
  "",
  "const decision = await client.simulate(policy.id, {",
  "  id: `sdk-example-${Date.now()}`,",
  '  network: "solana",',
  "  baseMint: policy.baseMint,",
  "  quoteMint: policy.quoteMint,",
  "  poolAddress: policy.approvedPoolAddresses[0],",
  '  dex: "sdk-example",',
  "  fetchedAt: new Date().toISOString(),",
  "  priceUsd: 1,",
  "  completeCandles: 2,",
  "});",
  "",
  "console.log(`${decision.action}: ${decision.reason}`);",
].join("\n");

const MCP_NPM_INSTALL_COMMANDS = [
  "npm install -g @sieralabssteward/mcp",
  "npx -y @sieralabssteward/mcp",
].join("\n");

const MCP_RUN_COMMAND =
  "node /absolute/path/to/reference-steward/packages/mcp/dist/index.js";

const MCP_CONFIG = [
  "{",
  '  "mcpServers": {',
  '    "reference-steward": {',
  '      "command": "npx",',
  '      "args": ["-y", "@sieralabssteward/mcp"],',
  '      "env": {',
  '        "REFERENCE_STEWARD_BASE_URL": "https://steward.sieralabs.com"',
  "      }",
  "    }",
  "  }",
  "}",
].join("\n");

const SDK_METHODS = [
  [
    "health()",
    "GET /health",
    "Runtime status, provider state, and store counts",
  ],
  ["listFeeds()", "GET /policies", "List signed feed governance policies"],
  [
    "getFeed(policyId)",
    "GET /feed/{id}",
    "Latest verified or held feed revision",
  ],
  [
    "latestReceipt(policyId?)",
    "GET /receipt/latest",
    "Latest evidence receipt, optionally filtered by policy",
  ],
  [
    "simulate(policyId, observation)",
    "POST /policies/{id}/simulate",
    "Non-mutating guardrail dry-run",
  ],
] as const;

const MCP_TOOLS = [
  [
    "reference_steward_health",
    "Runtime status, provider ingestion state, signer/frontend flags, and store counts",
  ],
  [
    "reference_steward_list_feeds",
    "Signed policies, exact mints, approved pools, corroboration, and hysteresis settings",
  ],
  [
    "reference_steward_get_feed",
    "Latest revision with price, active pool, evidence hash, signature, and decision id",
  ],
  [
    "reference_steward_latest_receipt",
    "Latest evidence receipt and Solana Devnet Memo proof",
  ],
  [
    "reference_steward_simulate",
    "Non-mutating dry-run for one observation or corroborating observation arrays",
  ],
] as const;

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#141414]">
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-2.5">
        <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#979797]">
          {title}
        </span>
        <CopyButton value={code} />
      </div>
      <pre
        tabIndex={0}
        className="max-w-full overflow-x-auto p-4 font-mono text-[12px] leading-relaxed text-[#dcdcdc] outline-none focus-visible:ring-2 focus-visible:ring-[#007cf7]"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

function StepCard({
  index,
  icon: Icon,
  title,
  children,
}: {
  index: string;
  icon: typeof Package;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="overflow-hidden bg-[#212121]">
      <div className="border-b border-white/[0.08] p-5 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#d6adf2]/15 text-[#e4c6f8]">
              <Icon className="h-4.5 w-4.5" />
            </span>
            <div>
              <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#979797]">
                {index}
              </div>
              <h2 className="text-lg font-semibold tracking-tight text-white">
                {title}
              </h2>
            </div>
          </div>
        </div>
      </div>
      <div className="space-y-4 p-5">{children}</div>
    </Card>
  );
}

function ReferenceTable({
  caption,
  rows,
}: {
  caption: string;
  rows: readonly (
    readonly [string, string] | readonly [string, string, string]
  )[];
}) {
  return (
    <div
      role="region"
      aria-label={`${caption} table`}
      tabIndex={0}
      className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#141414] outline-none focus-visible:ring-2 focus-visible:ring-[#007cf7]"
    >
      <table className="w-full min-w-[680px] border-collapse text-left text-xs">
        <caption className="border-b border-white/[0.08] px-4 py-3 text-left font-mono text-[11px] uppercase tracking-[0.1em] text-[#979797]">
          {caption}
        </caption>
        <tbody className="divide-y divide-white/[0.06]">
          {rows.map((row) => (
            <tr key={row[0]}>
              <td className="px-4 py-3 align-top font-mono text-[#e4c6f8]">
                {row[0]}
              </td>
              {row.length === 3 ? (
                <td className="px-4 py-3 align-top font-mono text-[#dcdcdc]">
                  {row[1]}
                </td>
              ) : null}
              <td className="px-4 py-3 align-top leading-relaxed text-[#979797]">
                {row[row.length - 1]}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SdkMcpTutorial() {
  return (
    <div className="min-h-screen bg-[#1a1a1a] text-white">
      <header className="border-b border-white/[0.08] bg-[#141414]">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-10">
          <a
            href="/"
            className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight text-white"
          >
            <BrandTile size={28} />
            <span>Reference Steward</span>
            <Badge variant="lavender">SDK + MCP</Badge>
          </a>
          <Button variant="outline" size="sm" asChild>
            <a href="/">← Back to Operator Console</a>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6 lg:px-10 lg:py-14">
        <section className="max-w-3xl">
          <Badge variant="lavender">Developer Tutorial</Badge>
          <h1 className="mt-4 text-[clamp(2.4rem,5vw,4.5rem)] font-medium leading-[1.01] tracking-[-0.045em] text-white">
            Build with Reference Steward in minutes.
          </h1>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#979797]">
            Install the typed TypeScript client, query live signed feed
            revisions and evidence receipts, dry-run policy guardrails, and
            expose the same verified read operations to any MCP client through
            the stdio server.
          </p>
        </section>

        <section className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4">
            <div className="font-mono text-2xl font-semibold text-white">5</div>
            <div className="mt-1 text-xs text-[#979797]">
              Verified public operations and MCP tools
            </div>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4">
            <div className="font-mono text-2xl font-semibold text-white">2</div>
            <div className="mt-1 text-xs text-[#979797]">
              Workspace packages: SDK and stdio MCP server
            </div>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#212121] p-4">
            <div className="font-mono text-2xl font-semibold text-white">
              Live
            </div>
            <div className="mt-1 text-xs text-[#979797]">
              Defaults to steward.sieralabs.com
            </div>
          </div>
        </section>

        <div className="mt-8 space-y-6">
          <StepCard index="01 / Install" icon={Package} title="Install the SDK">
            <p className="text-sm leading-relaxed text-[#979797]">
              Install the published{" "}
              <code className="font-mono text-[#dcdcdc]">
                @sieralabssteward/sdk
              </code>{" "}
              package directly from npm. The SDK has no runtime dependencies;
              Node.js 22+ is required. You can also build both workspace
              packages from source below.
            </p>
            <CodeBlock
              title="terminal · install published sdk"
              code={NPM_INSTALL_COMMAND}
            />
            <p className="text-sm leading-relaxed text-[#979797]">
              Alternative for source development: clone the repository, build
              both workspace packages, then install the local SDK path.
            </p>
            <CodeBlock
              title="terminal · clone and build packages"
              code={REPOSITORY_BUILD_COMMANDS}
            />
            <CodeBlock
              title="terminal · install local sdk source build"
              code={LOCAL_APPLICATION_INSTALL_COMMANDS}
            />
          </StepCard>

          <StepCard
            index="02 / Quickstart"
            icon={Terminal}
            title="Read live feeds and receipts"
          >
            <p className="text-sm leading-relaxed text-[#979797]">
              This example uses the real public API default. It reads service
              health, selects the live{" "}
              <code className="font-mono text-[#dcdcdc]">wsol-usdc</code>{" "}
              policy, fetches its latest signed revision, and prints the memo
              status from the newest evidence receipt.
            </p>
            <CodeBlock
              title="typescript · sdk quickstart"
              code={QUICKSTART_CODE}
            />
            <ReferenceTable
              caption="SDK methods · real endpoints only"
              rows={SDK_METHODS}
            />
          </StepCard>

          <StepCard
            index="03 / Simulator"
            icon={ShieldCheck}
            title="Dry-run guardrails without mutating state"
          >
            <p className="text-sm leading-relaxed text-[#979797]">
              The simulator posts synthetic observations to the guardrail engine
              without writing durable feed state. Use exact mints and approved
              pool addresses returned by{" "}
              <code className="font-mono text-[#dcdcdc]">listFeeds()</code>. A
              single observation commonly returns{" "}
              <code className="font-mono text-[#dcdcdc]">hold</code> for
              two-pool corroboration policies.
            </p>
            <CodeBlock
              title="typescript · simulator dry-run"
              code={SIMULATOR_CODE}
            />
          </StepCard>

          <StepCard
            index="04 / MCP"
            icon={Plug}
            title="Run the stdio MCP server"
          >
            <p className="text-sm leading-relaxed text-[#979797]">
              Install or run the published{" "}
              <code className="font-mono text-[#dcdcdc]">
                @sieralabssteward/mcp
              </code>{" "}
              package directly from npm, or build both workspace packages and
              run from source below. It defaults to the live public service;
              optional metered access uses{" "}
              <code className="font-mono text-[#dcdcdc]">
                REFERENCE_STEWARD_API_KEY
              </code>
              .
            </p>
            <CodeBlock
              title="terminal · install & run published mcp"
              code={MCP_NPM_INSTALL_COMMANDS}
            />
            <CodeBlock title="json · mcp client config" code={MCP_CONFIG} />
            <CodeBlock
              title="terminal · run local mcp source build"
              code={MCP_RUN_COMMAND}
            />
            <ReferenceTable
              caption="MCP tools · one-line reference"
              rows={MCP_TOOLS}
            />
          </StepCard>
        </div>

        <section className="mt-10 rounded-[28px] border border-white/[0.08] bg-[#141414] p-6 text-center sm:p-8">
          <h2 className="text-2xl font-semibold tracking-tight text-white">
            Inspect the live evidence path.
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-[#979797]">
            Compare SDK responses with the operator console, lineage drawer,
            OpenAPI document, and LLM-oriented API guide.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <Button asChild>
              <a href="/">Open operator console</a>
            </Button>
            <Button variant="outline" asChild>
              <a href="/openapi.yaml" target="_blank" rel="noreferrer noopener">
                OpenAPI YAML
              </a>
            </Button>
            <Button variant="glass" asChild>
              <a href="/llms.txt" target="_blank" rel="noreferrer noopener">
                LLMs guide
              </a>
            </Button>
          </div>
        </section>
      </main>
    </div>
  );
}
