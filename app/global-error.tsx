"use client";

import "./globals.css";

import { fontClassName } from "./fonts";
import { Button } from "@/app/components/ui/primitives";
import { errorReference } from "@/app/components/recovery/error-reference";
import { HomeOrWorkspaceLink } from "@/app/components/recovery/home-or-workspace-link";
import { RecoveryScreen } from "@/app/components/recovery/recovery-screen";

// Shown when the root layout itself fails, so it renders its own <html> and <body>.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body className={fontClassName}>
        <title>Something went wrong | Text2Task</title>
        <RecoveryScreen
          title="Something went wrong"
          lead="Text2Task couldn't load. Try again, and if it keeps happening, contact support."
          reference={errorReference(error)}
        >
          <Button variant="primary" size="lg" onClick={() => retry()}>
            Try again
          </Button>
          <p className="tt-auth-text">
            <HomeOrWorkspaceLink variant="text" />
          </p>
        </RecoveryScreen>
      </body>
    </html>
  );
}
