export type Pair = { network: string; baseMint: string; quoteMint: string };
export type Observation = Pair & {
  fetchedAt: string;
  tradeAt: string;
  candleComplete: boolean;
};

export function normalizePair(pair: Pair): Pair {
  return pair.baseMint <= pair.quoteMint
    ? { ...pair }
    : { ...pair, baseMint: pair.quoteMint, quoteMint: pair.baseMint };
}

export function exactPairMatch(a: Pair, b: Pair): boolean {
  const left = normalizePair(a);
  const right = normalizePair(b);
  return (
    left.network === right.network &&
    left.baseMint === right.baseMint &&
    left.quoteMint === right.quoteMint
  );
}

export function canPublish(
  observation: Observation,
  now: Date,
  maxAgeMs = 5 * 60_000,
): boolean {
  const fetched = Date.parse(observation.fetchedAt);
  const trade = Date.parse(observation.tradeAt);
  return (
    observation.candleComplete &&
    now.getTime() - fetched <= maxAgeMs &&
    trade <= now.getTime()
  );
}

export function monotonicRevision(previous: number, next: number): boolean {
  return Number.isInteger(next) && next > previous;
}
