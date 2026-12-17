import type { ReactNode } from "react";

import { AuthCard, AuthFrame, SupportLine } from "@/app/components/auth/auth-shell";

/**
 * Branded screen for "page not found" and "something went wrong": the logo,
 * one centered card with a single primary action, and a support line.
 * `reference` is a short code people can quote to support (an HTTP status or
 * a server error digest). It never carries an error message.
 */
export function RecoveryScreen({
  title,
  lead,
  reference,
  children,
}: {
  title: string;
  lead: string;
  reference?: string;
  children: ReactNode;
}) {
  return (
    <AuthFrame footer={<SupportLine prompt="Still stuck?" />}>
      <AuthCard title={title} lead={lead} align="center" headingId="recovery-heading">
        <div className="tt-auth-actions">{children}</div>
        {reference && <p className="tt-auth-small">{reference}</p>}
      </AuthCard>
    </AuthFrame>
  );
}
