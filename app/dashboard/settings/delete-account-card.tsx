"use client";

import { useState } from "react";
import { Button, Input } from "@/app/components/ui/primitives";
import { Dialog } from "@/app/components/ui/dialog";

export function DeleteAccountCard() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  function close() {
    if (pending) return;
    setOpen(false);
    setTyped("");
    setError("");
  }

  async function removeAccount(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (typed !== "DELETE" || pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: typed }),
      });
      const result: unknown = await response.json();
      if (response.ok) {
        window.location.replace("/");
        return;
      }
      const message = typeof result === "object" && result && "error" in result && typeof result.error === "string"
        ? result.error : "Deletion paused. Try again to continue.";
      setError(message);
    } catch {
      setError("Deletion could not be confirmed. Sign in to check or try again.");
    } finally {
      setPending(false);
    }
  }

  return <section className="tt-settings-card" data-tone="danger" aria-labelledby="settings-danger-zone">
    <div className="tt-settings-card-head"><h2 id="settings-danger-zone" className="tt-heading">Danger zone</h2></div>
    <div className="tt-settings-card-body">
      <div className="tt-settings-row">
        <div>
          <strong>Delete account</strong>
          <p className="tt-settings-text">Permanently deletes your workspace, projects, files and share links. Any active subscription is cancelled first. This can&apos;t be undone.</p>
        </div>
        <Button variant="danger" onClick={() => setOpen(true)}>Delete account…</Button>
      </div>
    </div>
    <Dialog open={open} title="Delete your Text2Task account?" onClose={close} closeDisabled={pending}>
      <form className="grid gap-4" onSubmit={removeAccount}>
        <p>We cancel any active Creem subscription first. Then we delete your sign-in, projects, tasks, clients, files, shared links, and messages.</p>
        <p>We keep the billing records required by law and a deletion record without workspace content. This action is permanent.</p>
        <Input label="Type DELETE to confirm" value={typed} onChange={(event) => setTyped(event.target.value)}
          autoComplete="off" spellCheck={false} dir="ltr" disabled={pending} />
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={pending}>Cancel</Button>
          <Button variant="danger" type="submit" loading={pending} disabled={typed !== "DELETE"}>Permanently delete account</Button>
        </div>
      </form>
    </Dialog>
  </section>;
}
