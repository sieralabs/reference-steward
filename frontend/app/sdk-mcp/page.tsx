import type { Metadata } from "next";
import { SdkMcpTutorial } from "../../components/SdkMcpTutorial";

export const metadata: Metadata = {
  title: "SDK + MCP Tutorial",
  description:
    "Install the Reference Steward TypeScript SDK, query live signed feeds, and connect the stdio MCP server to an MCP client.",
};

export default function SdkMcpPage() {
  return <SdkMcpTutorial />;
}
