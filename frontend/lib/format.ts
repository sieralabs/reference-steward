export const short = (value: string | null | undefined, size = 12): string =>
  value
    ? value.length <= size + 5
      ? value
      : `${value.slice(0, size)}…${value.slice(-4)}`
    : "—";

export const usd = (value: number | null | undefined): string => {
  if (value == null) return "—";
  const absolute = Math.abs(value);
  // Fixed fraction digits turn sub-cent and sub-micro token prices into
  // "$0.00". Significant digits preserve the first meaningful digits instead.
  if (absolute > 0 && absolute < 0.01) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumSignificantDigits: 6,
    }).format(value);
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: absolute < 1 ? 4 : 2,
  }).format(value);
};

export const formatTimestamp = (value: string | null | undefined): string => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

export const formatAge = (value: string | null | undefined): string => {
  if (!value) return "—";
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return "—";
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
};

export const isAbsoluteHttpUrl = (value: string | null): value is string =>
  typeof value === "string" && /^https?:\/\//i.test(value);
