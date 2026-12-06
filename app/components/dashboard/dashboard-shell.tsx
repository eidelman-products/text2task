"use client";

import { useEffect, useId, type ReactNode } from "react";
import { AiUsageSummaryProvider } from "@/lib/ai/use-ai-usage-summary";
import { Dialog } from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/primitives";
import "./ui/dashboard-theme.css";
import "./dashboard-shell.css";

type Props = {
  sidebar: ReactNode;
  children: ReactNode;
  activeNavLabel: string;
  isMobileSidebarOpen: boolean;
  onOpenMobileSidebar: () => void;
  onCloseMobileSidebar: () => void;
};

export default function DashboardShell({
  sidebar,
  children,
  activeNavLabel,
  isMobileSidebarOpen,
  onOpenMobileSidebar,
  onCloseMobileSidebar,
}: Props) {
  const drawerId = useId();
  const contentId = useId();

  useEffect(() => {
    if (!isMobileSidebarOpen) return;
    const viewport = window.matchMedia("(min-width: 901px)");
    function closeOnDesktop() {
      if (viewport.matches) onCloseMobileSidebar();
    }
    viewport.addEventListener("change", closeOnDesktop);
    closeOnDesktop();
    return () => viewport.removeEventListener("change", closeOnDesktop);
  }, [isMobileSidebarOpen, onCloseMobileSidebar]);

  return (
    <AiUsageSummaryProvider>
      <div className="dashboard-theme tt-shell">
        <a className="tt-skip-link tt-focus" href={`#${contentId}`}>Skip to content</a>
        <aside className="tt-shell-sidebar" aria-label="Workspace">
          {sidebar}
        </aside>
        <header className="tt-shell-mobile-header">
          <Button
            variant="secondary"
            aria-label="Open navigation"
            aria-haspopup="dialog"
            aria-expanded={isMobileSidebarOpen}
            aria-controls={drawerId}
            onClick={onOpenMobileSidebar}
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </Button>
          <span className="tt-heading">{activeNavLabel}</span>
        </header>
        <Dialog
          id={drawerId}
          className="tt-shell-drawer"
          title="Workspace"
          open={isMobileSidebarOpen}
          onClose={onCloseMobileSidebar}
        >
          <div onClick={(event) => {
            if (event.target instanceof Element && event.target.closest("a[href]")
              && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
              onCloseMobileSidebar();
            }
          }}>
            {sidebar}
          </div>
        </Dialog>
        <main className="tt-shell-main" id={contentId} tabIndex={-1}>
          <div className="tt-shell-content">{children}</div>
        </main>
      </div>
    </AiUsageSummaryProvider>
  );
}
