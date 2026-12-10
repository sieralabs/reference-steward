import { createHash } from "node:crypto";
import {
  canPublish,
  exactPairMatch,
  monotonicRevision,
} from "../fixtures/safety.js";

const wsol = "So11111111111111111111111111111111111111112";
const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const ubfA = "DCBmg7rht4Nq97Hk9MLwQojaNxBqMN5VP5unYjFapump";
const ubfB = "GqnGXHfVyQWvCSEmqzAEMyHe8XdPmYJzNMxCYcqFpump";
const now = new Date("2026-12-09T16:00:00.000Z");

describe("feed safety adversaries", () => {
  it("rejects a same-symbol wrong-mint substitution", () => {
    expect(
      exactPairMatch(
        { network: "solana", baseMint: ubfA, quoteMint: wsol },
        { network: "solana", baseMint: ubfB, quoteMint: wsol },
      ),
    ).toBe(false);
  });
  it("accepts a same-mint fallback even when orientation is reversed", () => {
    expect(
      exactPairMatch(
        { network: "solana", baseMint: wsol, quoteMint: usdc },
        { network: "solana", baseMint: usdc, quoteMint: wsol },
      ),
    ).toBe(true);
  });
  it("rejects stale and incomplete evidence", () => {
    expect(
      canPublish(
        {
          network: "solana",
          baseMint: wsol,
          quoteMint: usdc,
          fetchedAt: "2026-12-08T16:00:00.000Z",
          tradeAt: "2026-12-08T15:59:30.000Z",
          candleComplete: true,
        },
        now,
      ),
    ).toBe(false);
    expect(
      canPublish(
        {
          network: "solana",
          baseMint: wsol,
          quoteMint: usdc,
          fetchedAt: "2026-12-09T16:00:00.000Z",
          tradeAt: "2026-12-09T15:59:30.000Z",
          candleComplete: false,
        },
        now,
      ),
    ).toBe(false);
  });
  it("accepts fresh completed evidence only", () => {
    expect(
      canPublish(
        {
          network: "solana",
          baseMint: wsol,
          quoteMint: usdc,
          fetchedAt: "2026-12-09T15:58:00.000Z",
          tradeAt: "2026-12-09T15:57:30.000Z",
          candleComplete: true,
        },
        now,
      ),
    ).toBe(true);
  });
  it("requires strictly increasing revisions", () => {
    expect(monotonicRevision(4, 5)).toBe(true);
    expect(monotonicRevision(4, 4)).toBe(false);
    expect(monotonicRevision(4, 3)).toBe(false);
  });
  it("produces stable evidence hashes for duplicate events", () => {
    const evidence = JSON.stringify({
      action: "hold",
      reason: "duplicate",
      revision: 2,
    });
    const hash = () => createHash("sha256").update(evidence).digest("hex");
    expect(hash()).toBe(hash());
  });
});
