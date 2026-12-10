import { describe, expect, it } from "vitest";
import { usd } from "./format";

describe("usd", () => {
  it("keeps ordinary prices at two decimals", () => {
    expect(usd(184.23)).toBe("$184.23");
    expect(usd(0)).toBe("$0.00");
    expect(usd(null)).toBe("—");
  });

  it("shows meaningful digits for sub-cent and sub-micro token prices", () => {
    expect(usd(0.5)).toBe("$0.50");
    expect(usd(0.0005)).toBe("$0.0005");
    expect(usd(0.0000005)).toBe("$0.0000005");
    expect(usd(0.0000000005)).toBe("$0.0000000005");
  });
});
