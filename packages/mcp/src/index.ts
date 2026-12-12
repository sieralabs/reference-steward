#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { ReferenceStewardClient } from "@reference-steward/sdk";

const client = new ReferenceStewardClient({
  baseUrl: process.env.REFERENCE_STEWARD_BASE_URL,
  apiKey: process.env.REFERENCE_STEWARD_API_KEY,
});

const server = new McpServer({
  name: "reference-steward",
  version: "0.1.0",
});

const policyIdSchema = z
  .string()
  .min(1)
  .max(128)
  .describe("Reference Steward policy/feed id, for example wsol-usdc");

const observationSchema = z.object({
  id: z.string().min(1).describe("Unique synthetic observation id"),
  network: z
    .string()
    .optional()
    .describe("Network name; solana is the supported network"),
  baseMint: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .describe("Exact base token mint from the policy"),
  quoteMint: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .describe("Exact quote token mint from the policy"),
  poolAddress: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .describe("Approved pool address from the policy"),
  dex: z.string().optional(),
  fetchedAt: z.string().datetime({ offset: true }).optional(),
  source: z.string().optional(),
  priceUsd: z.number().finite().optional(),
  completeCandles: z.number().int().min(0).max(500).optional(),
  trades: z.array(z.unknown()).optional(),
  candles: z.array(z.unknown()).optional(),
});

function jsonResult(value: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(value, null, 2),
      },
    ],
  };
}

server.registerTool(
  "reference_steward_health",
  {
    title: "Reference Steward health",
    description:
      "Get runtime status, provider ingestion state, signer mode, and store counts.",
    inputSchema: {},
  },
  async () => jsonResult(await client.health()),
);

server.registerTool(
  "reference_steward_list_feeds",
  {
    title: "List signed feed policies",
    description:
      "List active signed feed governance policies, including exact mints, approved pools, corroboration, and hysteresis settings.",
    inputSchema: {},
  },
  async () => jsonResult(await client.listFeeds()),
);

server.registerTool(
  "reference_steward_get_feed",
  {
    title: "Get latest feed revision",
    description:
      "Get the latest verified or held feed revision for a policy, including status, priceUsd, active pool, evidence hash, signature, and decision id.",
    inputSchema: {
      policyId: policyIdSchema,
    },
  },
  async ({ policyId }) => jsonResult(await client.getFeed(policyId)),
);

server.registerTool(
  "reference_steward_latest_receipt",
  {
    title: "Get latest evidence receipt",
    description:
      "Get the latest evidence receipt and Solana Devnet Memo proof, optionally filtered to one policy.",
    inputSchema: {
      policyId: policyIdSchema.optional(),
    },
  },
  async ({ policyId }) => jsonResult(await client.latestReceipt(policyId)),
);

server.registerTool(
  "reference_steward_simulate",
  {
    title: "Dry-run policy guardrails",
    description:
      "Post one synthetic observation or an array of corroborating observations to the non-mutating policy simulator and return the resulting guardrail decision. The live implemented endpoint is POST /policies/{id}/simulate.",
    inputSchema: {
      policyId: policyIdSchema,
      observation: z.union([
        observationSchema,
        z.array(observationSchema).min(1).max(500),
      ]),
    },
  },
  async ({ policyId, observation }) =>
    jsonResult(await client.simulate(policyId, observation)),
);

await server.connect(new StdioServerTransport());
