import Link from "next/link";
import { hasLocalDemoClaim } from "@/lib/homepage-demo/local-claim.server";
import { HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH } from "@/lib/auth/homepage-demo-auth-intent";
import { redirect } from "next/navigation";
import DashboardClient from "../components/dashboard-client";
import { requireDashboardUser } from "@/lib/supabase/requireDashboardUser";
import { parseDashboardWorkspaceView } from "@/lib/dashboard/workspace-navigation";
import { isClientShareEnabled } from "@/lib/share/share-availability.server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

type DashboardPageProps = {
  searchParams: Promise<{ view?: string | string[]; taskId?: string | string[]; projectId?: string | string[];
    checkout?: string | string[]; checkout_id?: string | string[]; order_id?: string | string[];
    updateId?: string | string[]; messageId?: string | string[]; messageLinkId?: string | string[] }>;
};

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const appUser = await requireDashboardUser();

  const { view, taskId, projectId, updateId, messageId, messageLinkId, checkout, checkout_id, order_id } = await searchParams;
  if (checkout === "success") {
    const destination = new URLSearchParams({ checkout });
    if (typeof checkout_id === "string") destination.set("checkout_id", checkout_id);
    if (typeof order_id === "string") destination.set("order_id", order_id);
    redirect("/dashboard/settings/billing?" + destination);
  }
  const rawView = Array.isArray(view) ? view[0] : view;
  const rawTaskId = Array.isArray(taskId) ? taskId[0] : taskId;
  const parsedTaskId = rawTaskId ? Number(rawTaskId) : NaN;
  const initialTaskId = Number.isFinite(parsedTaskId) ? parsedTaskId : null;
  const initialProjectId = z.string().uuid().safeParse(Array.isArray(projectId) ? projectId[0] : projectId).data ?? null;
  const initialView = initialTaskId === null && !initialProjectId ? parseDashboardWorkspaceView(rawView) : "tasks";
  const clientShareEnabled = isClientShareEnabled();
  const update = z.uuid().safeParse(updateId).data;
  const message = z.uuid().safeParse(messageId).data;
  const link = z.uuid().safeParse(messageLinkId).data;
  let initialMessage: { id: string; linkId: string; canReply: boolean } | undefined;
  if (clientShareEnabled && initialProjectId && message && link) {
    const supabase = await createClient();
    const { data } = await supabase.from("share_messages").select("id,project_share_links!inner(state)")
      .eq("user_id", appUser.id).eq("project_id", initialProjectId).eq("id", message)
      .eq("share_link_id", link).eq("author_type", "client").maybeSingle();
    const share = Array.isArray(data?.project_share_links) ? data.project_share_links[0] : data?.project_share_links;
    if (data && share) initialMessage = { id: message, linkId: link, canReply: share.state !== "revoked" };
  }

  const hasDemo = await hasLocalDemoClaim();
  return (
    <DashboardClient
      key={`${initialView}:${initialTaskId ?? ""}:${initialProjectId ?? ""}:${update ?? ""}:${initialMessage?.id ?? ""}`}
      email={appUser.email}
      userId={appUser.id}
      initialPlan={appUser.plan}
      initialView={initialView}
      initialTaskId={initialTaskId}
      initialProjectId={initialProjectId}
      initialUpdateId={update}
      initialMessage={initialMessage}
      clientShareEnabled={clientShareEnabled}
    >
      {hasDemo && (
        <aside aria-label="Unsaved demo project" style={{
          padding: "14px 18px", marginBottom: 20, borderRadius: 14, background: "#eff6ff",
          border: "1px solid #bfdbfe", color: "#041835", overflowWrap: "anywhere",
        }}>
          You have an unsaved project from the demo:{" "}
          <Link href={HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH} prefetch={false}
            style={{ color: "#0057c7", fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3 }}>
            Save it to this workspace
          </Link>
          <div style={{ fontSize: 14, marginTop: 4 }}>Signed in as <bdi>{appUser.email}</bdi></div>
        </aside>
      )}
    </DashboardClient>
  );
}
