import type { Metadata } from "next";
import { ConsoleApp } from "../components/ConsoleApp";

export const metadata: Metadata = {
  title: "Verified Long-Tail Solana Price Feeds",
};

export default function Page() {
  return <ConsoleApp />;
}
