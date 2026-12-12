# Reference Steward MCP server

Stdio MCP server exposing the public Reference Steward read operations and non-mutating simulator through MCP tools. It uses `@reference-steward/sdk` and defaults to the live service at `https://steward.sieralabs.com`.

## Build and run

```bash
git clone https://github.com/sieralabs/reference-steward.git
cd reference-steward
pnpm install --frozen-lockfile
pnpm --filter @reference-steward/sdk build
pnpm --filter @reference-steward/mcp build

node packages/mcp/dist/index.js
```

The server communicates over stdio; run it from an MCP client rather than as a standalone interactive CLI.

## MCP client configuration

```json
{
  "mcpServers": {
    "reference-steward": {
      "command": "node",
      "args": [
        "/absolute/path/to/reference-steward/packages/mcp/dist/index.js"
      ],
      "env": {
        "REFERENCE_STEWARD_BASE_URL": "https://steward.sieralabs.com"
      }
    }
  }
}
```

Optional metered access:

```json
{
  "REFERENCE_STEWARD_API_KEY": "stwd_live_replace_me"
}
```

Do not commit real API keys. API keys are only sent when the configured base URL uses HTTPS.

## Tools

| Tool                               | Operation                      | Description                                                                                               |
| ---------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `reference_steward_health`         | `GET /health`                  | Runtime status, provider ingestion state, signer/frontend flags, and store counts                         |
| `reference_steward_list_feeds`     | `GET /policies`                | List signed feed governance policies, exact mints, approved pools, corroboration, and hysteresis settings |
| `reference_steward_get_feed`       | `GET /feed/{id}`               | Latest verified or held feed revision with price, active pool, evidence hash, signature, and decision id  |
| `reference_steward_latest_receipt` | `GET /receipt/latest`          | Latest evidence receipt and Solana Devnet Memo proof, optionally filtered by `policyId`                   |
| `reference_steward_simulate`       | `POST /policies/{id}/simulate` | Non-mutating guardrail dry-run for a synthetic observation                                                |

The simulator does not mutate durable feed state. Use exact mints and approved pool addresses from `reference_steward_list_feeds`. The `observation` argument accepts either one object or an array of corroborating observation objects; a single observation commonly returns `hold` for two-pool corroboration policies.

> Simulator route note: `openapi.yaml` currently labels the simulator as `/feed/{id}/simulate`, but that route returns 404 on the live service. This server calls the real implemented route, `POST /policies/{id}/simulate`.
