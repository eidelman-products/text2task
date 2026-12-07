import Link from "next/link";
import RoutedDashboardShell from "@/app/components/dashboard/routed-dashboard-shell";
import { Card, EmptyState } from "@/app/components/ui/primitives";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { activityTime } from "@/lib/dashboard/activity-time";
import { getProjectPageHref } from "@/lib/dashboard/workspace-navigation";
import { unreadClientMessages } from "@/lib/dashboard/client-messages.server";
import { requireDashboardUser } from "@/lib/supabase/requireDashboardUser";
import { createClient } from "@/lib/supabase/server";
import "@/app/components/dashboard/extract/round-b.css";

const pageSize = 25;

export default async function ClientUpdatesPage() {
  const owner = await requireDashboardUser();
  const supabase = await createClient();
  const [messages, updates] = await Promise.all([
    unreadClientMessages(supabase, owner.id)?.order("created_at", { ascending: false }).order("id").limit(pageSize),
    supabase.from("project_updates").select("id,project_id,status,created_at,projects!inner(id,title,client_id,client_name)", { count: "exact" })
      .eq("user_id", owner.id).in("status", ["analyzed", "reviewed", "applied"]).is("projects.deleted_at", null)
      .order("created_at", { ascending: false }).order("id").limit(pageSize),
  ]);

  return <RoutedDashboardShell email={owner.email} plan={owner.plan} activeDestination="client-updates" activeLabel="Client updates">
    <section className="tt-round-b">
      <h1 className="tt-heading">Client updates</h1>
      {messages && <Card className="tt-round-b-stack">
        <h2 className="tt-heading">New client messages</h2>
        {messages.error ? <p role="alert">Client messages are temporarily unavailable.</p> : !messages.data?.length ?
          <EmptyState title="You’re all caught up" description="New replies from shared projects appear here." /> :
          <ul className="tt-files-list">{messages.data.map(message => {
            const project = Array.isArray(message.projects) ? message.projects[0] : message.projects;
            const time = activityTime(message.created_at);
            return <li className="tt-files-row tt-interactive-surface" key={message.id}>
              <ClientAvatar name={project?.client_name ?? message.author_display_name ?? "Client"} clientId={project?.client_id} />
              <div><Link className="tt-focus tt-surface-target" href={getProjectPageHref(message.project_id, undefined, {
                messageId: message.id, messageLinkId: message.share_link_id,
              })}><bdi dir="auto">{project?.title || "Open project"}</bdi></Link>
                <p dir="auto">{message.body}</p></div>
              <time dateTime={message.created_at} title={time.title}>{time.label}</time>
            </li>;
          })}</ul>}
        {(messages.count ?? 0) > pageSize && <p>Showing the {pageSize} latest unread messages.</p>}
      </Card>}
      <Card className="tt-round-b-stack">
        <h2 className="tt-heading">Recent updates</h2>
        {updates.error ? <p role="alert">Client updates are temporarily unavailable.</p> : !updates.data?.length ?
          <EmptyState title="No client updates yet" description="Reviewed client updates will appear here." /> :
          <ul className="tt-files-list">{updates.data.map(update => {
            const project = Array.isArray(update.projects) ? update.projects[0] : update.projects;
            const time = activityTime(update.created_at);
            return <li className="tt-files-row tt-interactive-surface" key={update.id}>
              <ClientAvatar name={project?.client_name || "Client"} clientId={project?.client_id} />
              <div><Link className="tt-focus tt-surface-target" href={getProjectPageHref(update.project_id, undefined, { updateId: update.id })}>
                <bdi dir="auto">{project?.title || "Open project update"}</bdi></Link>
                <p>{update.status === "applied" ? "Applied" : "Analyzed"}</p></div>
              <time dateTime={update.created_at} title={time.title}>{time.label}</time>
            </li>;
          })}</ul>}
        {(updates.count ?? 0) > pageSize && <p>Showing the {pageSize} most recent updates.</p>}
      </Card>
    </section>
  </RoutedDashboardShell>;
}
