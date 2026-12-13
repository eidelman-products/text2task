import type { Metadata } from "next";
import HomepageDemoReviewClient from "./HomepageDemoReviewClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your project draft is ready | Text2Task",
  description: "Save the project and tasks prepared from your message.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function HomepageDemoReviewPage() {
  return <HomepageDemoReviewClient />;
}
