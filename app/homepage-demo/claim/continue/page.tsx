import type { Metadata } from "next";
import { hasLocalDemoClaim } from "@/lib/homepage-demo/local-claim.server";
import { redirect } from "next/navigation";

import {
  HOMEPAGE_DEMO_CLAIM_LOGIN_PATH,
} from "@/lib/auth/homepage-demo-auth-intent";
import { createClient } from "@/lib/supabase/server";
import { AuthFrame } from "@/app/components/auth/auth-shell";

import HomepageDemoClaimContinuationClient from "./HomepageDemoClaimContinuationClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Saving your project | Text2Task",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
    },
  },
};

export default async function HomepageDemoClaimContinuationPage() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user?.id || !user.email) {
    redirect(HOMEPAGE_DEMO_CLAIM_LOGIN_PATH);
  }

  const hasDraft = await hasLocalDemoClaim();

  return (
    <AuthFrame>
      <HomepageDemoClaimContinuationClient email={user.email} accountId={user.id} hasDraft={hasDraft} />
    </AuthFrame>
  );
}
