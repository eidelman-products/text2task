import Link from "next/link";
import { HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH } from "@/lib/auth/homepage-demo-auth-intent";
import "./auth.css";

/** Dashboard reminder for a demo project that this browser has not saved yet. */
export function DemoSaveBanner({ email }: { email: string }) {
  return (
    <aside aria-label="Unsaved demo project" className="tt-auth-banner">
      <div>
        <p><strong>You have an unsaved project from the demo.</strong></p>
        <p className="tt-auth-small">Signed in as <bdi>{email}</bdi></p>
      </div>
      <Link
        href={HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH}
        prefetch={false}
        className="tt-button tt-focus"
        data-variant="secondary"
      >
        Save to my workspace
      </Link>
    </aside>
  );
}
