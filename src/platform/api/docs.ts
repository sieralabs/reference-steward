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
      responses:
        "200":
          description: Ordered list of decisions and revisions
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
  /api/billing/plans:
    get:
      summary: List API pricing plans and quotas
      responses:
        "200":
          description: Tier list and treasury details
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
Repository: https://github.com/sieralabs/reference-steward
OpenAPI: https://steward.sieralabs.com/openapi.yaml

## TypeScript SDK
- Install: \`npm install @sieralabssteward/sdk\`
- Usage: \`import { ReferenceStewardClient } from "@sieralabssteward/sdk"; const client = new ReferenceStewardClient({ baseUrl: "https://steward.sieralabs.com" })\`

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
- \`GET /feed/{id}\` — Latest feed revision (\`status\`, \`priceUsd\`, \`activePoolAddress\`, \`evidenceHash\`, \`signature\`).
- \`GET /feed/{id}/history\` — Revision & decision history.
- \`POST /policies/{id}/simulate\` — Non-mutating guardrail dry-run simulator.
- \`GET /receipt/latest\` — Latest evidence receipt (supports optional \`?policyId=\`) + Solana Devnet Memo proof.
- \`GET /receipt/{id}\` — Cryptographic evidence bundle + Solana Devnet Memo transaction signature & explorer URL.
- \`GET /lineage/{id}\` — Full lineage from CoinGecko pool observations -> decision -> signed revision -> Devnet Memo receipt.
- \`GET /stream\` — SSE real-time revision stream.
- \`GET /openapi.yaml\` — Machine-readable OpenAPI 3.1 YAML specification.
`;
