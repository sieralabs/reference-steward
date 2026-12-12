# Reference Steward SDK

Typed TypeScript client for the public Reference Steward API at `https://steward.sieralabs.com`.

It wraps only operations that exist in the deployed service:

| Method                            | Endpoint                       | Purpose                                                |
| --------------------------------- | ------------------------------ | ------------------------------------------------------ |
| `health()`                        | `GET /health`                  | Runtime status, provider state, and store counts       |
| `listFeeds()`                     | `GET /policies`                | List signed feed governance policies                   |
| `getFeed(policyId)`               | `GET /feed/{id}`               | Latest verified or held feed revision                  |
| `latestReceipt(policyId?)`        | `GET /receipt/latest`          | Latest evidence receipt, optionally filtered by policy |
| `simulate(policyId, observation)` | `POST /policies/{id}/simulate` | Non-mutating guardrail dry-run                         |

> Simulator route note: `openapi.yaml` currently labels the simulator as `/feed/{id}/simulate`, but that route returns 404 on the live service. The implemented non-mutating route is `POST /policies/{id}/simulate`, so the SDK uses the real responding route.

## Install

The package is not published to npm yet. Build it from the repository, then install it locally in your project:

```bash
git clone https://github.com/sieralabs/reference-steward.git
cd reference-steward
pnpm install --frozen-lockfile
pnpm --filter @reference-steward/sdk build

# from your application
npm install /path/to/reference-steward/packages/sdk
```

The SDK has no runtime dependencies. Node.js 22+ is recommended.

## Quickstart

```ts
import { ReferenceStewardClient } from "@reference-steward/sdk";

const client = new ReferenceStewardClient();

const health = await client.health();
console.log(
  `${health.status}: ${health.counts?.policies ?? "unknown"} policies`,
);

const feeds = await client.listFeeds();
const policy = feeds.find((feed) => feed.id === "wsol-usdc") ?? feeds[0];
if (!policy) {
  throw new Error("No feed policies are available");
}

const revision = await client.getFeed(policy.id);
console.log(
  `${revision.policyId}: ${revision.status}, price ${revision.priceUsd ?? "unavailable"}`,
);

const receipt = await client.latestReceipt(policy.id);
console.log(`receipt ${receipt.id}: memo ${receipt.memoStatus}`);
```

## Simulator dry-run

`simulate` sends synthetic observations to the live guardrail engine without mutating durable feed state. Use the exact mints and an approved pool from the signed policy:

```ts
import { ReferenceStewardClient } from "@reference-steward/sdk";

const client = new ReferenceStewardClient();
const policy = await client
  .listFeeds()
  .then((feeds) => feeds.find((feed) => feed.id === "wsol-usdc"));

if (!policy) throw new Error("wsol-usdc policy not found");

const decision = await client.simulate(policy.id, {
  id: `sdk-example-${Date.now()}`,
  network: "solana",
  baseMint: policy.baseMint,
  quoteMint: policy.quoteMint,
  poolAddress: policy.approvedPoolAddresses[0],
  dex: "sdk-example",
  fetchedAt: new Date().toISOString(),
  priceUsd: 1,
  completeCandles: 2,
});

console.log(`${decision.action}: ${decision.reason}`);
```

A single observation is not enough to satisfy a two-pool corroboration policy, so a `hold` decision is a valid result.

## Configuration

```ts
const client = new ReferenceStewardClient({
  baseUrl: "https://steward.sieralabs.com",
  apiKey: process.env.STEWARD_API_KEY, // optional x-api-key for metered access
});
```

When an API key or authorization header is configured, the client requires an HTTPS `baseUrl`. Requests do not follow redirects, so credentials or simulator payloads cannot be forwarded to an unexpected origin.

## Errors

Non-2xx responses throw `ReferenceStewardApiError` with `status`, `statusText`, `url`, and the parsed response `body`:

```ts
import {
  ReferenceStewardApiError,
  ReferenceStewardClient,
} from "@reference-steward/sdk";

try {
  await new ReferenceStewardClient().getFeed("missing-policy");
} catch (error) {
  if (error instanceof ReferenceStewardApiError) {
    console.error(`${error.status}:`, error.body);
  }
}
```

The package also continues to export the revision-aware `FeedClient` primitives used internally by the operator console.
