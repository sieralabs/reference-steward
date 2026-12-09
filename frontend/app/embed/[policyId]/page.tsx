import type { Metadata } from "next";
import { EmbedSurface } from "../../../components/EmbedSurface";

export const metadata: Metadata = {
  title: "Publisher Embed",
  robots: { index: false, follow: false },
};

export default async function EmbedPage({
  params,
}: {
  params: Promise<{ policyId: string }>;
}) {
  const { policyId } = await params;
  return <EmbedSurface policyId={policyId} />;
}
