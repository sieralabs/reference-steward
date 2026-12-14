import type { Metadata } from "next";
import { DocsClient } from "../../components/DocsClient";

export const metadata: Metadata = {
  title: "Documentation",
  description:
    "Technical handbook, REST API reference, OpenAPI/Swagger, TypeScript SDK, MCP server, and USDC billing guide for Reference Steward.",
};

export default function DocsPage() {
  return <DocsClient />;
}
