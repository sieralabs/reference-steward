import type { Metadata } from "next";
import { ConsoleApp } from "../components/ConsoleApp";

export const metadata: Metadata = {
  title: "Operator Console",
};

export default function Page() {
  return <ConsoleApp />;
}
