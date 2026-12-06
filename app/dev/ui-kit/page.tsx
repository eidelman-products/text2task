import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import UiKit from "./ui-kit";

export const metadata: Metadata = {
  title: "UI kit",
  robots: { index: false, follow: false },
};

export default async function UiKitPage() {
  await connection();
  const deployment = process.env.VERCEL_ENV;
  if (deployment !== "preview" && (deployment || process.env.NODE_ENV !== "development")) {
    notFound();
  }
  return <UiKit />;
}
