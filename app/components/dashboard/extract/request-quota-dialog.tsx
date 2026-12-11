"use client";

import Link from "next/link";
import CreditPackButtons from "@/app/components/credit-pack-buttons";
import { Dialog } from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/primitives";
import type { AiQuotaNotice } from "@/lib/ai/usage-summary";

export function RequestQuotaDialog({ notice, complimentary, onClose }: {
  notice: AiQuotaNotice | null;
  complimentary?: boolean;
  onClose: () => void;
}) {
  return <Dialog open={Boolean(notice)} title="You’re out of AI actions" onClose={onClose}>
    {notice && <div className="tt-round-b-stack">
      <p>{notice.message}</p>
      {notice.canBuyCredits && !complimentary && <><p>Purchased actions last 12 months and work on either plan.</p>
        <CreditPackButtons bestValue /></>}
      {notice.canUpgrade && <div className="tt-round-b-stack">
        <p><strong>Free</strong> · 30 lifetime actions.<br /><strong>Pro</strong> · 300 actions every billing period.</p>
        <Link href="/dashboard/settings/billing" className="tt-button tt-focus" data-variant="primary">Explore Pro</Link>
      </div>}
      <Button variant="text" onClick={onClose}>Close</Button>
    </div>}
  </Dialog>;
}
