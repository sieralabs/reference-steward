import type { NextConfig } from "next";

const proxyTarget = process.env.STEWARD_API_PROXY_TARGET?.replace(/\/+$/, "");

const apiPrefixes = [
  "/health",
  "/openapi.yaml",
  "/llms.txt",
  "/policies",
  "/feed",
  "/stream",
  "/receipt",
  "/lineage",
  "/api",
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  async rewrites() {
    if (!proxyTarget) return [];
    return apiPrefixes.flatMap((prefix) => [
      { source: prefix, destination: `${proxyTarget}${prefix}` },
      {
        source: `${prefix}/:path*`,
        destination: `${proxyTarget}${prefix}/:path*`,
      },
    ]);
  },
};

export default nextConfig;
