"use client";

import { Button } from "@/app/components/ui/primitives";
import { errorReference } from "@/app/components/recovery/error-reference";
import { HomeOrWorkspaceLink } from "@/app/components/recovery/home-or-workspace-link";
import { RecoveryScreen } from "@/app/components/recovery/recovery-screen";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RecoveryScreen
      title="Something went wrong"
      lead="This page couldn't load. Try again, and if it keeps happening, contact support."
      reference={errorReference(error)}
    >
      <Button variant="primary" size="lg" onClick={() => retry()}>
        Try again
      </Button>
      <p className="tt-auth-text">
        <HomeOrWorkspaceLink variant="text" />
      </p>
    </RecoveryScreen>
  );
}
