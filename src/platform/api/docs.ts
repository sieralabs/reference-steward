export const OPENAPI_YAML = `openapi: 3.1.0
info:
  title: Reference Steward API
  version: 0.1.0
  description: >
    Autonomous market-data feed steward for long-tail Solana markets with
    exact-mint identity validation, N-pool corroboration, Ed25519 signed
    policies and feed revisions, and Solana Devnet Memo evidence receipts.
  license:
    name: MIT
    url: https://github.com/sieralabs/reference-steward
servers:
  - url: https://steward.sieralabs.com
    description: Production host
paths:
  /health:
    get:
      summary: Runtime health, signer mode, and provider ingestion status
      responses:
        "200":
          description: Service health summary
          content:
            application/json:
              schema:
                type: object
                properties:
                  ok:
                    type: boolean
                  status:
                    type: string
                  provider:
                    $ref: "#/components/schemas/ProviderStatus"
  /policies:
    get:
      summary: List admitted feed governance policies
      responses:
        "200":
          description: JSON array of policies
    post:
      summary: Register or update an Ed25519-signed policy version
      responses:
        "201":
          description: Created initial policy version
        "200":
          description: Stored updated policy version
  /policies/{id}:
    get:
      summary: Get active policy and latest signed revision
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Policy object with approved pools and signer metadata
  /policies/{id}/versions:
    get:
      summary: List all retained signed versions of a policy
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Array of retained policy versions
  /feed/{id}:
    get:
      summary: Get the latest verified or held feed state for a policy
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Current revision with priceUsd, evidenceHash, and signature
  /feed/{id}/history:
    get:
      summary: List historical feed revisions and stewardship decisions
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
        - name: format
          in: query
          required: false
          schema:
            type: string
            enum:
              - full
          description: Set format=full to receive both revisions and decisions
      responses:
        "200":
          description: Ordered list of decisions (or decisions + revisions when format=full)
  /feed/{id}/revisions:
    get:
      summary: List retained signed feed revisions for a policy
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Array of signed FeedRevision entries
  /feed/{id}/events:
    get:
      summary: Server-Sent Events stream for a single policy feed
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: text/event-stream filtered to one policy
  /policies/{id}/simulate:
    post:
      summary: Dry-run a synthetic pool observation against policy guardrails
      description: Requires either a nonempty JSON-encoded observation query parameter or a JSON request body containing an observation payload
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
        - name: observation
          in: query
          required: false
          schema:
            type: string
          description: JSON-encoded pool observation; alternative to a request body
      requestBody:
        required: false
        content:
          application/json:
            schema:
              description: Observation payload; canonical form is an object with an observations array, while a single observation object or array is also accepted
              anyOf:
                - type: object
                  required:
                    - observation
                  not:
                    required:
                      - observations
                  properties:
                    observation:
                      $ref: "#/components/schemas/SimulationObservation"
                - type: object
                  required:
                    - observations
                  properties:
                    observations:
                      type: array
                      minItems: 1
                      maxItems: 500
                      items:
                        $ref: "#/components/schemas/SimulationObservation"
                - $ref: "#/components/schemas/SimulationObservation"
                - type: array
                  minItems: 1
                  maxItems: 500
                  items:
                    $ref: "#/components/schemas/SimulationObservation"
      responses:
        "200":
          description: Resulting decision action without mutating durable state
        "400":
          description: Missing or invalid observation input
  /receipt/latest:
    get:
      summary: Retrieve the most recent evidence receipt (filterable by ?policyId)
      parameters:
        - name: policyId
          in: query
          required: false
          schema:
            type: string
      responses:
        "200":
          description: Latest evidence receipt with memoStatus, memoSignature, and explorerUrl
  /receipt/{id}:
    get:
      summary: Retrieve evidence bundle hash and Solana Devnet Memo anchor proof
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Evidence receipt with memoStatus, memoSignature, and explorerUrl
  /lineage/{id}:
    get:
      summary: Inspect full decision, revision, observations, and receipt lineage
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Complete lineage audit payload
  /stream:
    get:
      summary: Server-Sent Events stream of signed feed revisions
      responses:
        "200":
          description: text/event-stream feed updates
  /admin/cycle:
    post:
      summary: Execute a signed-admin evaluation cycle for one or all policies
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                policyId:
                  type: string
                observation:
                  $ref: "#/components/schemas/SimulationObservation"
                observations:
                  oneOf:
                    - $ref: "#/components/schemas/SimulationObservation"
                    - type: array
                      minItems: 1
                      maxItems: 500
                      items:
                        $ref: "#/components/schemas/SimulationObservation"
      responses:
        "200":
          description: Cycle results and outbox drain summary
        "401":
          description: Missing or invalid STEWARD_ADMIN_TOKEN bearer token
  /api/billing/plans:
    get:
      summary: List API pricing plans and quotas
      responses:
        "200":
          description: Tier list and treasury details
  /api/dashboard/challenge:
    post:
      summary: Issue an Ed25519 Sign-In With Solana authentication nonce
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - wallet
              properties:
                wallet:
                  type: string
      responses:
        "200":
          description: Challenge nonce and signing statement
  /api/dashboard/verify:
    post:
      summary: Verify signed SIWS challenge and issue dashboard session token
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - wallet
                - nonce
                - signature
              properties:
                wallet:
                  type: string
                nonce:
                  type: string
                signature:
                  type: string
      responses:
        "200":
          description: Session token and wallet summary
  /api/dashboard/me:
    get:
      summary: Fetch authenticated wallet plan, monthly usage, keys, and USDC orders
      responses:
        "200":
          description: Account summary, keys, and orders
  /api/dashboard/trial:
    post:
      summary: Activate 14-day Pro Trial for the signed-in wallet
      responses:
        "200":
          description: Updated account summary
  /api/dashboard/keys:
    get:
      summary: List active and revoked API keys for the signed-in wallet
      responses:
        "200":
          description: Key list
    post:
      summary: Create a new stwd_live_ API key
      requestBody:
        required: false
        content:
          application/json:
            schema:
              type: object
              properties:
                label:
                  type: string
      responses:
        "201":
          description: Created key secret (shown once) and metadata
  /api/dashboard/keys/{id}:
    delete:
      summary: Revoke an existing API key by id
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "200":
          description: Revoked key record
  /api/billing/checkout:
    post:
      summary: Create a Mainnet SPL USDC upgrade order intent
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - tier
              properties:
                tier:
                  type: string
                  enum:
                    - pro
                    - institutional
      responses:
        "201":
          description: Order intent with treasury address, amount, and mint
  /api/billing/confirm:
    post:
      summary: Verify and settle a Mainnet SPL USDC transfer signature
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - orderId
                - txSignature
              properties:
                orderId:
                  type: string
                txSignature:
                  type: string
      responses:
        "200":
          description: Settled order and upgraded account tier
  /api/billing/rpc:
    post:
      summary: Authenticated Solana RPC proxy for transaction preparation
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - method
              properties:
                jsonrpc:
                  type: string
                id:
                  type: integer
                method:
                  type: string
                params:
                  type: array
                  items: {}
      responses:
        "200":
          description: JSON-RPC result
  /api/docs:
    get:
      summary: Interactive Swagger UI for the Reference Steward API
      responses:
        "200":
          description: HTML Swagger UI documentation page
  /api/docs/json:
    get:
      summary: OpenAPI 3.0.3 JSON specification
      responses:
        "200":
          description: Machine-readable OpenAPI JSON document
  /openapi.yaml:
    get:
      summary: OpenAPI 3.1 specification (YAML)
      responses:
        "200":
          description: OpenAPI YAML document
  /llms.txt:
    get:
      summary: Plain-text documentation guide for LLM agents
      responses:
        "200":
          description: Plain-text llms.txt reference
components:
  schemas:
    ProviderStatus:
      type: object
      required:
        - enabled
        - name
      properties:
        enabled:
          type: boolean
          description: Whether provider ingestion is configured for this runtime
        name:
          type: string
          enum:
            - coingecko
          description: Stable machine-readable provider identifier
        running:
          type: boolean
          description: True only while a metadata or evidence cycle is actively executing; false between scheduled cycles
        mode:
          type: string
          enum:
            - scheduled
          description: Provider ingestion runs periodic cycles rather than a continuous stream
        status:
          type: string
          enum:
            - running-cycle
            - waiting-for-next-cycle
            - stopped
          description: Current periodic execution state
        metadataPollIntervalMs:
          type: integer
          minimum: 0
          description: Interval between scheduled pool metadata refreshes
        evidencePollIntervalMs:
          type: integer
          minimum: 0
          description: Interval between scheduled evidence cycles
        lastMetadataAt:
          type:
            - string
            - "null"
          format: date-time
        lastEvidenceAt:
          type:
            - string
            - "null"
          format: date-time
        lastError:
          type:
            - string
            - "null"
        lastDecisions:
          type: integer
        rateBudget:
          type:
            - object
            - "null"
          properties:
            used:
              type: integer
            remaining:
              type: integer
            cap:
              type: integer
            windowMs:
              type: integer
    SimulationObservation:
      type: object
      required:
        - id
        - baseMint
        - quoteMint
        - poolAddress
      properties:
        id:
          type: string
          minLength: 1
          maxLength: 256
          pattern: \\S
        network:
          type: string
          enum:
            - solana
          default: solana
        baseMint:
          type: string
          minLength: 1
          maxLength: 256
          pattern: \\S
          description: Base token mint; must differ from quoteMint after trimming
        quoteMint:
          type: string
          minLength: 1
          maxLength: 256
          pattern: \\S
          description: Quote token mint; must differ from baseMint after trimming
        poolAddress:
          type: string
          minLength: 1
          maxLength: 256
          pattern: \\S
        dex:
          type: string
          maxLength: 64
          pattern: \\S
          default: unknown
        source:
          type: string
          maxLength: 64
          pattern: \\S
          default: captured
        fetchedAt:
          type: string
          format: date-time
        priceUsd:
          type: number
        completeCandles:
          type: integer
          minimum: 0
          maximum: 500
        trades:
          type: array
          items:
            type: object
        candles:
          type: array
          items:
            type: object
`;

export const LLMS_TXT = `# Reference Steward
> Fail-closed autonomous market-data feed steward for long-tail Solana pools.

Host: https://steward.sieralabs.com
Docs: https://steward.sieralabs.com/docs
Swagger UI: https://steward.sieralabs.com/api/docs
OpenAPI JSON: https://steward.sieralabs.com/api/docs/json
OpenAPI YAML: https://steward.sieralabs.com/openapi.yaml
SDK + MCP Guide: https://steward.sieralabs.com/sdk-mcp
Repository: https://github.com/sieralabs/reference-steward

## TypeScript SDK & MCP Server
- SDK Install: \`npm install @sieralabssteward/sdk\`
- SDK Usage: \`import { ReferenceStewardClient } from "@sieralabssteward/sdk"; const client = new ReferenceStewardClient({ baseUrl: "https://steward.sieralabs.com" })\`
- MCP Server: \`npx -y @sieralabssteward/mcp\` (5 stdio tools: \`reference_steward_health\`, \`reference_steward_list_feeds\`, \`reference_steward_get_feed\`, \`reference_steward_latest_receipt\`, \`reference_steward_simulate\`)

## What Reference Steward Does
Reference Steward watches approved Solana liquidity pools via CoinGecko Pro Onchain API, enforces strict exact-mint identity checks, N-pool corroboration, and hysteresis before publishing or switching a feed revision, and signs both policies and revisions with Ed25519. Each published or held decision's deterministic evidence hash is anchored on Solana Devnet via SPL Memo.

## Live Policies
- \`punch-sol\`: PUNCH / SOL (PumpSwap + Meteora, 2-pool corroboration)
- \`fartcoin-sol\`: FARTCOIN / SOL (Raydium + Orca, 2-pool corroboration)
- \`wif-sol\`: WIF / SOL (Raydium + Orca, 2-pool corroboration)
- \`wsol-usdc\`: wSOL / USDC (Orca + Raydium CLMM, 2-pool corroboration failover benchmark)

## Primary Endpoints
- \`GET /health\` — Runtime status, Ed25519 signer mode, scheduled provider ingestion mode/intervals, and policy/observation/decision counts.
- \`GET /policies\` — List active Ed25519-signed governance policies.
- \`POST /policies\` — Submit a newly versioned Ed25519-signed policy draft.
- \`GET /policies/{id}\` — Active policy and approved pools.
- \`GET /policies/{id}/versions\` — Retained signed policy versions.
- \`POST /policies/{id}/simulate\` — Non-mutating guardrail dry-run simulator.
- \`GET /feed/{id}\` — Latest feed revision (\`status\`, \`priceUsd\`, \`activePoolAddress\`, \`evidenceHash\`, \`signature\`).
- \`GET /feed/{id}/history\` — Revision & decision history (supports \`?format=full\`).
- \`GET /feed/{id}/revisions\` — Historical signed feed revisions.
- \`GET /feed/{id}/events\` — Policy-filtered Server-Sent Events stream.
- \`GET /receipt/latest\` — Latest evidence receipt (supports optional \`?policyId=\`) + Solana Devnet Memo proof.
- \`GET /receipt/{id}\` — Cryptographic evidence bundle + Solana Devnet Memo transaction signature & explorer URL.
- \`GET /lineage/{id}\` — Full lineage from CoinGecko pool observations -> decision -> signed revision -> Devnet Memo receipt.
- \`GET /stream\` — Global SSE real-time revision stream.
- \`GET /api/billing/plans\` — API pricing tiers, quotas, and Mainnet USDC treasury details.
- \`GET /api/docs\` — Interactive Swagger UI documentation.
- \`GET /api/docs/json\` — OpenAPI 3.0.3 JSON specification.
- \`GET /openapi.yaml\` — Machine-readable OpenAPI 3.1 YAML specification.
`;

export function buildOpenApiJson() {
  const optionalMeteredSecurity = [
    {},
    { ApiKeyHeader: [] },
    { BearerAuth: [] },
  ];
  const observationSchemaRef = {
    $ref: "#/components/schemas/SimulationObservation",
  };
  const observationListSchema = {
    type: "array",
    minItems: 1,
    maxItems: 500,
    items: observationSchemaRef,
  };
  const simulatePayloadSchema = {
    description:
      "Observation payload; accepts { observations: [...] }, { observation }, a single observation object, or an array of observations.",
    anyOf: [
      {
        type: "object",
        required: ["observation"],
        properties: {
          observation: observationSchemaRef,
        },
      },
      {
        type: "object",
        required: ["observations"],
        properties: {
          observations: observationListSchema,
        },
      },
      observationSchemaRef,
      observationListSchema,
    ],
  };

  return {
    openapi: "3.0.3",
    info: {
      title: "Reference Steward API",
      version: "0.1.0",
      description:
        "Autonomous exact-mint market-data feed steward for Solana pools — CoinGecko Pro Onchain telemetry, N-pool corroboration, hysteresis switching, Ed25519 signed revisions, Solana Devnet Memo receipts, and SIWS + Mainnet USDC billing.",
      contact: {
        name: "SIERA Labs",
        url: "https://github.com/sieralabs/reference-steward",
      },
      license: {
        name: "MIT",
        url: "https://github.com/sieralabs/reference-steward/blob/main/LICENSE",
      },
    },
    servers: [
      {
        url: "https://steward.sieralabs.com",
        description: "Production runtime",
      },
      {
        url: "/",
        description: "Current host",
      },
    ],
    tags: [
      {
        name: "Health & Docs",
        description:
          "Runtime health, telemetry, and machine-readable specifications",
      },
      {
        name: "Policies",
        description:
          "Signed feed governance policies and non-mutating guardrail simulation",
      },
      {
        name: "Feeds & Streaming",
        description: "Signed feed revisions, decision history, and SSE streams",
      },
      {
        name: "Audit & Lineage",
        description:
          "SHA-256 evidence bundles, full lineage, and Solana Devnet Memo proofs",
      },
      {
        name: "Billing & Keys",
        description:
          "Ed25519 SIWS authentication, API keys, and Mainnet SPL USDC settlement",
      },
      {
        name: "Operations",
        description: "Operator-authenticated cycle evaluation",
      },
    ],
    components: {
      securitySchemes: {
        ApiKeyHeader: {
          type: "apiKey",
          in: "header",
          name: "x-api-key",
          description:
            "Optional metered API key (`stwd_live_...`) for higher rate limits on feed/policy/receipt routes.",
        },
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          description:
            "Bearer token (`stwd_live_...`, dashboard session token, or `STEWARD_ADMIN_TOKEN` for `/admin/cycle`).",
        },
      },
      schemas: {
        ProviderStatus: {
          type: "object",
          required: ["enabled", "name"],
          properties: {
            enabled: { type: "boolean" },
            name: { type: "string", enum: ["coingecko"] },
            running: { type: "boolean" },
            mode: { type: "string", enum: ["scheduled"] },
            status: {
              type: "string",
              enum: ["running-cycle", "waiting-for-next-cycle", "stopped"],
            },
            metadataPollIntervalMs: { type: "integer", minimum: 0 },
            evidencePollIntervalMs: { type: "integer", minimum: 0 },
            lastMetadataAt: {
              type: "string",
              format: "date-time",
              nullable: true,
            },
            lastEvidenceAt: {
              type: "string",
              format: "date-time",
              nullable: true,
            },
            lastError: { type: "string", nullable: true },
            lastDecisions: { type: "integer" },
            rateBudget: {
              type: "object",
              nullable: true,
              properties: {
                used: { type: "integer" },
                remaining: { type: "integer" },
                cap: { type: "integer" },
                windowMs: { type: "integer" },
              },
            },
          },
        },
        SimulationObservation: {
          type: "object",
          required: ["id", "baseMint", "quoteMint", "poolAddress"],
          properties: {
            id: { type: "string", minLength: 1, maxLength: 256 },
            network: { type: "string", enum: ["solana"], default: "solana" },
            baseMint: { type: "string", minLength: 1, maxLength: 256 },
            quoteMint: { type: "string", minLength: 1, maxLength: 256 },
            poolAddress: { type: "string", minLength: 1, maxLength: 256 },
            dex: { type: "string", maxLength: 64, default: "unknown" },
            source: { type: "string", maxLength: 64, default: "captured" },
            fetchedAt: { type: "string", format: "date-time" },
            priceUsd: { type: "number" },
            completeCandles: { type: "integer", minimum: 0, maximum: 500 },
            trades: { type: "array", items: { type: "object" } },
            candles: { type: "array", items: { type: "object" } },
          },
        },
      },
    },
    paths: {
      "/health": {
        get: {
          tags: ["Health & Docs"],
          summary: "Runtime health, signer mode, and provider ingestion status",
          responses: {
            "200": { description: "Service health summary" },
          },
        },
      },
      "/policies": {
        get: {
          tags: ["Policies"],
          summary: "List admitted feed governance policies",
          security: [{}, { ApiKeyHeader: [] }, { BearerAuth: [] }],
          responses: {
            "200": { description: "Array of Ed25519-signed Policy objects" },
          },
        },
        post: {
          tags: ["Policies"],
          summary: "Register or update an Ed25519-signed policy version",
          security: [{}, { ApiKeyHeader: [] }, { BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { type: "object" },
              },
            },
          },
          responses: {
            "201": {
              description: "Created initial policy version (version = 1)",
            },
            "200": { description: "Stored updated policy version" },
            "401": { description: "Invalid policy signature" },
            "403": {
              description:
                "Signer mismatch or unauthorized signer for admitted ID",
            },
            "409": { description: "Invalid version sequence" },
          },
        },
      },
      "/policies/{id}": {
        get: {
          tags: ["Policies"],
          summary: "Get active policy by ID",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
          ],
          responses: {
            "200": { description: "Signed Policy metadata and approved pools" },
            "404": { description: "Policy not found" },
          },
        },
      },
      "/policies/{id}/versions": {
        get: {
          tags: ["Policies"],
          summary: "List all retained signed versions of a policy",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
          ],
          responses: {
            "200": { description: "Ordered array of retained policy versions" },
          },
        },
      },
      "/policies/{id}/simulate": {
        post: {
          tags: ["Policies"],
          summary:
            "Dry-run synthetic pool observation(s) against policy guardrails",
          description:
            "Non-mutating guardrail evaluation. Accepts `{ observation }`, `{ observations: [...] }`, a single observation object, an array of observations, or `?observation=` JSON query param.",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
            {
              name: "observation",
              in: "query",
              required: false,
              schema: { type: "string" },
            },
          ],
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: simulatePayloadSchema,
              },
            },
          },
          responses: {
            "200": {
              description:
                "Guardrail dry-run decision (`publish`, `hold`, `switch`, `rollback`, `restore`)",
            },
            "400": { description: "Missing or invalid observation input" },
            "404": { description: "Policy not found" },
          },
        },
      },
      "/feed/{id}": {
        get: {
          tags: ["Feeds & Streaming"],
          summary: "Get the latest signed feed revision for a policy",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
          ],
          responses: {
            "200": {
              description:
                "Current FeedRevision (`status`, `priceUsd`, `activePoolAddress`, `evidenceHash`, `signature`)",
            },
            "404": {
              description: "Feed unavailable — no approved revision exists",
            },
          },
        },
      },
      "/feed/{id}/history": {
        get: {
          tags: ["Feeds & Streaming"],
          summary:
            "List historical decisions (and revisions when ?format=full)",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
            {
              name: "format",
              in: "query",
              required: false,
              schema: { type: "string", enum: ["full"] },
            },
          ],
          responses: {
            "200": {
              description:
                "Ordered decision history (or `{ revisions, decisions }` with `format=full`)",
            },
          },
        },
      },
      "/feed/{id}/revisions": {
        get: {
          tags: ["Feeds & Streaming"],
          summary: "List historical signed feed revisions for a policy",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
          ],
          responses: {
            "200": { description: "Array of FeedRevision objects" },
          },
        },
      },
      "/feed/{id}/events": {
        get: {
          tags: ["Feeds & Streaming"],
          summary: "Policy-scoped Server-Sent Events stream",
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
          ],
          responses: {
            "200": {
              description: "`text/event-stream` emitting `revision` events",
            },
          },
        },
      },
      "/stream": {
        get: {
          tags: ["Feeds & Streaming"],
          summary: "Global Server-Sent Events stream across all policies",
          responses: {
            "200": {
              description:
                "`text/event-stream` emitting signed revision updates",
            },
          },
        },
      },
      "/receipt/latest": {
        get: {
          tags: ["Audit & Lineage"],
          summary:
            "Get the latest evidence receipt (optionally filtered by ?policyId)",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "policyId",
              in: "query",
              required: false,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
          ],
          responses: {
            "200": {
              description:
                "EvidenceReceipt with SHA-256 hash and Solana Devnet Memo status",
            },
            "404": { description: "Receipt not found" },
          },
        },
      },
      "/receipt/{id}": {
        get: {
          tags: ["Audit & Lineage"],
          summary: "Get evidence receipt by receipt ID or decision ID",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": {
              description:
                "EvidenceReceipt with canonical bundle, `memoSignature`, and `explorerUrl`",
            },
            "404": { description: "Receipt not found" },
          },
        },
      },
      "/lineage/{id}": {
        get: {
          tags: ["Audit & Lineage"],
          summary:
            "Inspect full audit lineage (observations -> decision -> revision -> receipt)",
          security: optionalMeteredSecurity,
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
              example: "wsol-usdc",
            },
          ],
          responses: {
            "200": { description: "Complete lineage bundle" },
            "404": { description: "Lineage not found" },
          },
        },
      },
      "/admin/cycle": {
        post: {
          tags: ["Operations"],
          summary: "Run an operator-authenticated ingestion/evaluation cycle",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    policyId: { type: "string" },
                    observation: observationSchemaRef,
                    observations: {
                      oneOf: [observationSchemaRef, observationListSchema],
                    },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Cycle decisions and outbox drain status" },
            "401": { description: "Unauthorized without STEWARD_ADMIN_TOKEN" },
          },
        },
      },
      "/api/billing/plans": {
        get: {
          tags: ["Billing & Keys"],
          summary:
            "List API pricing plans, quotas, and Mainnet USDC treasury wallet",
          responses: {
            "200": { description: "Billing tiers and USDC configuration" },
          },
        },
      },
      "/api/dashboard/challenge": {
        post: {
          tags: ["Billing & Keys"],
          summary: "Request an Ed25519 Sign-In With Solana challenge message",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["wallet"],
                  properties: {
                    wallet: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "SIWS nonce and message to sign" },
          },
        },
      },
      "/api/dashboard/verify": {
        post: {
          tags: ["Billing & Keys"],
          summary: "Verify Ed25519 wallet signature and open dashboard session",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["wallet", "nonce", "signature"],
                  properties: {
                    wallet: { type: "string" },
                    nonce: { type: "string" },
                    signature: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Dashboard bearer session token" },
          },
        },
      },
      "/api/dashboard/me": {
        get: {
          tags: ["Billing & Keys"],
          summary:
            "Fetch signed-in wallet account tier, usage, API keys, and orders",
          security: [{ BearerAuth: [] }],
          responses: {
            "200": { description: "Account state and API keys" },
          },
        },
      },
      "/api/dashboard/trial": {
        post: {
          tags: ["Billing & Keys"],
          summary: "Activate 14-day Pro Trial (one-time per wallet)",
          security: [{ BearerAuth: [] }],
          responses: {
            "200": { description: "Upgraded trial account state" },
          },
        },
      },
      "/api/dashboard/keys": {
        get: {
          tags: ["Billing & Keys"],
          summary: "List wallet API keys",
          security: [{ BearerAuth: [] }],
          responses: {
            "200": { description: "API keys array" },
          },
        },
        post: {
          tags: ["Billing & Keys"],
          summary: "Issue a new metered stwd_live_ API key",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    label: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            "201": { description: "New API key plaintext secret (shown once)" },
          },
        },
      },
      "/api/dashboard/keys/{id}": {
        delete: {
          tags: ["Billing & Keys"],
          summary: "Revoke an API key",
          security: [{ BearerAuth: [] }],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": { description: "Revoked key record" },
          },
        },
      },
      "/api/billing/checkout": {
        post: {
          tags: ["Billing & Keys"],
          summary: "Create a Mainnet SPL USDC checkout order intent",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["tier"],
                  properties: {
                    tier: { type: "string", enum: ["pro", "institutional"] },
                  },
                },
              },
            },
          },
          responses: {
            "201": { description: "Payment intent details" },
          },
        },
      },
      "/api/billing/confirm": {
        post: {
          tags: ["Billing & Keys"],
          summary: "Confirm on-chain SPL USDC transfer and upgrade plan",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["orderId", "txSignature"],
                  properties: {
                    orderId: { type: "string" },
                    txSignature: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Confirmed order and upgraded tier" },
          },
        },
      },
      "/api/billing/rpc": {
        post: {
          tags: ["Billing & Keys"],
          summary:
            "Signed-in Solana RPC proxy for building USDC checkout transactions",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["method"],
                  properties: {
                    jsonrpc: { type: "string" },
                    id: { type: "integer" },
                    method: { type: "string" },
                    params: { type: "array", items: {} },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Solana JSON-RPC response" },
          },
        },
      },
      "/api/docs": {
        get: {
          tags: ["Health & Docs"],
          summary: "Interactive Swagger UI",
          responses: {
            "200": { description: "HTML Swagger UI page" },
          },
        },
      },
      "/api/docs/json": {
        get: {
          tags: ["Health & Docs"],
          summary: "OpenAPI 3.0.3 JSON specification",
          responses: {
            "200": { description: "OpenAPI JSON spec" },
          },
        },
      },
      "/openapi.yaml": {
        get: {
          tags: ["Health & Docs"],
          summary: "OpenAPI 3.1.0 YAML specification",
          responses: {
            "200": { description: "OpenAPI YAML spec" },
          },
        },
      },
      "/llms.txt": {
        get: {
          tags: ["Health & Docs"],
          summary: "LLM agent discovery guide",
          responses: {
            "200": { description: "Plain-text llms.txt" },
          },
        },
      },
    },
  };
}

export function renderSwaggerHtml(): string {
  return `<!doctype html>
<html lang="en" style="background:#141414;color:#ffffff;color-scheme:dark">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <title>Reference Steward — OpenAPI / Swagger UI</title>
    <style>
      :root {
        color-scheme: dark;
      }
      html, body {
        margin: 0;
        padding: 0;
        background: #141414;
        color: #ffffff;
        font-family: Inter, system-ui, -apple-system, sans-serif;
      }
    </style>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.18.2/swagger-ui.css" crossorigin="anonymous" />
    <style>
      .rs-sw-bar {
        position: sticky;
        top: 0;
        z-index: 20;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 24px;
        background: rgba(20, 20, 20, 0.94);
        backdrop-filter: blur(12px);
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      }
      .rs-sw-brand {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        font-weight: 700;
        font-size: 15px;
        color: #ffffff;
        text-decoration: none;
      }
      .rs-sw-badge {
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        padding: 3px 9px;
        border-radius: 999px;
        color: #d6adf2;
        border: 1px solid rgba(214, 173, 242, 0.35);
        background: rgba(214, 173, 242, 0.12);
      }
      .rs-sw-links {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .rs-sw-links a {
        color: #dcdcdc;
        text-decoration: none;
        font-size: 13px;
        padding: 6px 12px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.04);
      }
      .rs-sw-links a:hover {
        color: #ffffff;
        border-color: rgba(214, 173, 242, 0.55);
      }
      .rs-sw-links a.primary {
        color: #141414;
        background: #d6adf2;
        border-color: #d6adf2;
        font-weight: 600;
      }
      #swagger-ui {
        max-width: 1240px;
        margin: 0 auto;
        padding: 20px 24px 64px;
      }
      .swagger-ui, .swagger-ui .info .title, .swagger-ui .opblock-tag,
      .swagger-ui .opblock .opblock-summary-path,
      .swagger-ui .opblock .opblock-summary-description,
      .swagger-ui .tab li, .swagger-ui label, .swagger-ui table thead tr td,
      .swagger-ui table thead tr th, .swagger-ui .parameter__name,
      .swagger-ui .response-col_status, .swagger-ui .response-col_description,
      .swagger-ui .markdown p, .swagger-ui .markdown code {
        color: #efefef !important;
      }
      .swagger-ui .info .title small {
        background: #212121 !important;
        color: #d6adf2 !important;
      }
      .swagger-ui .scheme-container {
        background: #1a1a1a !important;
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 14px;
        box-shadow: none !important;
      }
      .swagger-ui .opblock {
        background: #1a1a1a !important;
        border-color: rgba(255, 255, 255, 0.1) !important;
        border-radius: 12px !important;
      }
      .swagger-ui .opblock .opblock-section-header {
        background: #212121 !important;
      }
      .swagger-ui input, .swagger-ui select, .swagger-ui textarea {
        background: #141414 !important;
        color: #ffffff !important;
        border-color: rgba(255, 255, 255, 0.18) !important;
      }
      .swagger-ui .btn {
        color: #ffffff !important;
        border-color: rgba(255, 255, 255, 0.24) !important;
      }
      .swagger-ui .btn.execute {
        background: #d6adf2 !important;
        color: #141414 !important;
        border-color: #d6adf2 !important;
        font-weight: 600 !important;
      }
      .swagger-ui svg {
        fill: currentColor;
      }
    </style>
  </head>
  <body>
    <div class="rs-sw-bar">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <a class="rs-sw-brand" href="/">Reference Steward</a>
        <span class="rs-sw-badge">OpenAPI / Swagger UI</span>
      </div>
      <div class="rs-sw-links">
        <a href="/">← Console</a>
        <a href="/docs">Handbook Docs</a>
        <a href="/sdk-mcp">SDK + MCP</a>
        <a href="/dashboard">API Keys</a>
        <a href="/openapi.yaml">OpenAPI YAML</a>
        <a class="primary" href="/api/docs/json">OpenAPI JSON</a>
      </div>
    </div>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5.18.2/swagger-ui-bundle.js" crossorigin="anonymous"></script>
    <script>
      window.addEventListener("load", function () {
        if (window.SwaggerUIBundle) {
          window.SwaggerUIBundle({
            url: "/api/docs/json",
            dom_id: "#swagger-ui",
            deepLinking: true,
            defaultModelsExpandDepth: 1,
            docExpansion: "list",
            tryItOutEnabled: true,
          });
        }
      });
    </script>
  </body>
</html>`;
}
