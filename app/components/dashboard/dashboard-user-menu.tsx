"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/app/components/ui/primitives";
import { getAccountDisplayName } from "@/lib/dashboard/account-display-name";
import { getDashboardRoutedHref } from "@/lib/dashboard/workspace-navigation";

export default function DashboardUserMenu({ email }: { email?: string }) {
  const [open, setOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const displayName = getAccountDisplayName(email);
  const [first, second] = displayName.split(/\s+/);
  const initials = second ? Array.from(first)[0] + Array.from(second)[0] : Array.from(first).slice(0, 2).join("");

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  async function handleLogout() {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Logout failed");
      window.location.href = "/login";
    } catch {
      setIsLoggingOut(false);
      setLogoutError("Could not sign out. Please try again.");
    }
  }

  return (
    <div ref={menu} onKeyDown={(event) => {
      if (event.key !== "Escape" || !open) return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    }}>
      <button ref={trigger} type="button" className="tt-button tt-account-trigger tt-focus"
        aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((current) => !current)}>
        <span aria-hidden="true" className="tt-account-avatar">{initials.toUpperCase()}</span>
        <span className="tt-account-name">
          <span dir="auto">{displayName}</span>
          <small>Settings</small>
        </span>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="m5 7.5 5 5 5-5" />
        </svg>
      </button>
      <div id={panelId} className="tt-account-panel" hidden={!open}>
        {email && <p dir="auto">{email}</p>}
        <a href={getDashboardRoutedHref("settings")} className="tt-button tt-focus" data-variant="text">Account settings</a>
        <a href={getDashboardRoutedHref("billing")} className="tt-button tt-focus" data-variant="text">Plan &amp; billing</a>
        <a href={getDashboardRoutedHref("support")} className="tt-button tt-focus" data-variant="text">Support &amp; feedback</a>
        <Button variant="text" onClick={handleLogout} loading={isLoggingOut}>
          {isLoggingOut ? "Signing out…" : "Sign out"}
        </Button>
        {logoutError && <p role="alert" className="tt-field-error">{logoutError}</p>}
      </div>
    </div>
  );
}
