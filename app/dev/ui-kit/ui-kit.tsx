"use client";

import { useState, type ReactNode } from "react";
import { AiActionsMeter } from "@/app/components/ui/ai-actions-meter";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { DeadlineBadge } from "@/app/components/ui/deadline-badge";
import { Dialog } from "@/app/components/ui/dialog";
import {
  Button, Card, EmptyState, Input, ProgressBar, Select, StatusPill, Textarea,
} from "@/app/components/ui/primitives";
import { showToast } from "@/app/components/ui/toast";
import type { AiUsageSummary } from "@/lib/ai/usage-summary";
import { parseDateOnly } from "@/lib/tasks/date-only";
import "./ui-kit.css";

const today = parseDateOnly("2026-12-02") ?? undefined;
const clients = ["Cedar Lane", "סטודיו גפן", "Bloom", "Monday Studio", "Atelier 27", "Harbor & Pine"];
const free: AiUsageSummary = {
  plan: "free", used: 10, allowance: 30, resetAt: null, creditBalance: 0, nearestExpiry: null, actionsLeft: 20,
};
const pro: AiUsageSummary = {
  ...free, plan: "pro", used: 125, allowance: 300, resetAt: "2026-12-25T12:00:00Z", actionsLeft: 175,
};
const plans = [
  { title: "Free", summary: free },
  { title: "Pro", summary: pro },
  { title: "Free with credits", summary: { ...free, creditBalance: 100, nearestExpiry: "2027-12-20T12:00:00Z", actionsLeft: 120 } },
  { title: "Low Free balance", summary: { ...free, used: 25, actionsLeft: 5 } },
  { title: "Low Pro balance", summary: { ...pro, used: 270, actionsLeft: 30 } },
  { title: "Exhausted Free", summary: { ...free, used: 30, actionsLeft: 0 } },
  { title: "Exhausted Pro", summary: { ...pro, used: 300, actionsLeft: 0 } },
];
const colors = [
  ["Brand", "brand"], ["Brand hover", "brand-hover"], ["Brand soft", "brand-soft"], ["On brand soft", "brand-on-soft"],
  ["AI", "ai"], ["AI soft", "ai-soft"], ["On AI soft", "ai-on-soft"], ["Ink", "ink"],
  ["Secondary text", "text-2"], ["Meta text", "text-3"], ["Background", "bg"], ["Surface", "surface"],
  ["Border", "border"], ["Divider", "divider"], ["Overdue", "danger"], ["Soon / waiting", "warning"],
  ["Done", "success"], ["Not started", "neutral-status"],
];

function KitSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <section className="tt-kit-section">
        <h2 className="tt-heading">{title}</h2>
        {children}
      </section>
    </Card>
  );
}

export default function UiKit() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [surfaceSelected, setSurfaceSelected] = useState(false);

  return (
    <main className="tt-kit">
      <h1 className="tt-heading">UI kit</h1>
      <KitSection title="Color and type">
        <div className="tt-kit-swatches">
          {colors.map(([label, token]) => (
            <div key={token}>
              <span style={{ background: `var(--tt-${token})` }} aria-hidden="true" />
              {label}
            </div>
          ))}
        </div>
        <p className="tt-heading tt-kit-page-title">Page title · DM Sans 28</p>
        <p className="tt-heading tt-kit-section-title">Section · DM Sans 16</p>
        <p>Body · Inter 14</p>
        <p className="tt-kit-meta">Meta · Inter 13</p>
      </KitSection>
      <KitSection title="Buttons">
        <div className="tt-kit-row">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="text">Text button</Button>
          <Button variant="danger">Revoke link</Button>
          <Button variant="secondary" size="sm">Small</Button>
          <Button variant="secondary" size="lg">Large</Button>
          <Button disabled>Disabled</Button>
          <Button loading>Saving…</Button>
        </div>
      </KitSection>
      <KitSection title="Interactive surfaces">
        <div className="tt-kit-grid">
          <Card interactive>
            <Button className="tt-surface-target" variant={surfaceSelected ? "primary" : "text"}
              aria-pressed={surfaceSelected} onClick={() => setSurfaceSelected((value) => !value)}>
              Select project card
            </Button>
          </Card>
          <Card>Read-only summary</Card>
        </div>
      </KitSection>
      <KitSection title="Status, deadlines and progress">
        <div className="tt-kit-row">
          <StatusPill status="not-started" />
          <StatusPill status="in-progress" />
          <StatusPill status="waiting-on-client" />
          <StatusPill status="done" />
        </div>
        <div className="tt-kit-row">
          {["2026-11-29", "2026-12-02", "2026-12-04", "2026-12-10", "אחרי החג", null].map((deadline) => (
            <DeadlineBadge key={deadline ?? "none"} deadline={deadline} today={today} />
          ))}
        </div>
        <div className="tt-kit-grid">
          <ProgressBar label="Not started" value={0} max={5} />
          <ProgressBar label="In progress" value={3} max={5} />
          <ProgressBar label="Completed" value={5} max={5} />
        </div>
      </KitSection>
      <KitSection title="Client avatars">
        <div className="tt-kit-row">
          {clients.map((name) => (
            <div key={name} className="tt-kit-client">
              <ClientAvatar name={name} />
              <bdi dir="auto">{name}</bdi>
            </div>
          ))}
        </div>
      </KitSection>
      <KitSection title="Fields">
        <div className="tt-kit-grid">
          <Input label="Client email" type="email" placeholder="dana@example.com" hint="Used for client replies." />
          <Input label="Project name" required defaultValue="מאפיית הפינה המתוקה" />
          <Input label="Reply address" type="email" defaultValue="dana" error="Enter a valid email address." />
          <Textarea label="Project notes" defaultValue="לאשר את מועד ההשקה" />
          <Select label="Project status" defaultValue="progress">
            <option value="new">Not started</option>
            <option value="progress">In progress</option>
            <option value="done">Done</option>
          </Select>
          <Input label="Owner" value="Dana" disabled />
        </div>
      </KitSection>
      <KitSection title="Card and empty state">
        <Card>
          <EmptyState
            title="No projects yet"
            description="Start with a client request."
            action={<Button variant="secondary" onClick={() => setDialogOpen(true)}>Open a request</Button>}
          />
        </Card>
      </KitSection>
      <KitSection title="Dialog and toasts">
        <div className="tt-kit-row">
          <Button variant="secondary" onClick={() => setDialogOpen(true)}>Open dialog</Button>
          <Button variant="secondary" onClick={() => showToast("Project saved", "success")}>Success toast</Button>
          <Button variant="secondary" onClick={() => showToast("The request is being reviewed")}>Info toast</Button>
          <Button variant="secondary" onClick={() => showToast("Could not save project", "error")}>Error toast</Button>
        </div>
        <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} title="Rename project" description="Enter a name for the project.">
          <form className="tt-kit-section" onSubmit={(event) => {
            event.preventDefault();
            setDialogOpen(false);
            showToast("Project saved", "success");
          }}>
            <Input label="Project name" defaultValue="מאפיית הפינה המתוקה" required />
            <div className="tt-kit-row">
              <Button variant="secondary" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit">Save</Button>
            </div>
          </form>
        </Dialog>
      </KitSection>
      <KitSection title="AI actions meter">
        <div className="tt-kit-grid">
          {plans.map(({ title, summary }) => (
            <div key={title} className="tt-kit-section">
              <h3 className="tt-heading">{title}</h3>
              <AiActionsMeter summary={summary} />
              <AiActionsMeter summary={summary} variant="expanded" />
            </div>
          ))}
          <AiActionsMeter summary={null} plan="free" loading />
          <AiActionsMeter summary={null} plan="pro" />
        </div>
      </KitSection>
    </main>
  );
}
