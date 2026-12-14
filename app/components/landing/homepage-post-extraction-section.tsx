import Link from "next/link";
import type { ReactNode } from "react";

import {
  PRODUCT_SHOTS,
  type ProductShotImage,
} from "@/lib/marketing/product-shots";

import {
  BrowserFrame,
  CalendarPanel,
  ClientPagePanel,
  ClientUpdatePanel,
  FilesPanel,
  HistoryPanel,
  TodayPanel,
} from "./homepage-app-panels";
import HomepageShowcaseTabs from "./homepage-showcase-tabs.client";
import { ArrowRightIcon } from "./marketing-icons";
import { ZoomableShot } from "./marketing-zoom.client";

type ShowcaseFeature = Readonly<{
  id: string;
  title: string;
  description: string;
  url: string;
  shotName: string;
  image: ProductShotImage | null;
  drawn: ReactNode;
  more?: Readonly<{ href: string; label: string }>;
}>;

const features: readonly ShowcaseFeature[] = [
  {
    id: "today",
    title: "Projects that show what's urgent",
    description:
      "See overdue work, upcoming deadlines and money at risk the moment you open the app.",
    url: "text2task.com/dashboard",
    shotName: "Today",
    image: PRODUCT_SHOTS.today,
    drawn: <TodayPanel />,
    more: {
      href: "/solutions/freelancer-project-management-software",
      label: "More about project views",
    },
  },
  {
    id: "client-updates",
    title: "Client updates, applied with care",
    description:
      "Paste the client's follow-up. See each change before it applies, and undo if needed.",
    url: "text2task.com/dashboard/client-updates",
    shotName: "Client update review",
    image: PRODUCT_SHOTS.clientUpdate,
    drawn: <ClientUpdatePanel />,
    more: {
      href: "/features/client-feedback-to-tasks",
      label: "More about client updates",
    },
  },
  {
    id: "client-page",
    title: "A private link for your client",
    description:
      "Share progress and choose exactly what they see. Optional PIN and messages.",
    url: "text2task.com/share/…",
    shotName: "client page",
    image: PRODUCT_SHOTS.clientPage,
    drawn: <ClientPagePanel />,
    more: {
      href: "/features/client-project-tracker",
      label: "More about the client page",
    },
  },
  {
    id: "calendar",
    title: "Work calendar",
    description: "Project and task deadlines in month and week views.",
    url: "text2task.com/dashboard/calendar",
    shotName: "Work calendar",
    image: PRODUCT_SHOTS.calendar,
    drawn: <CalendarPanel />,
    more: {
      href: "/features/project-deadline-calendar",
      label: "More about the work calendar",
    },
  },
  {
    id: "files",
    title: "Files and notes in one place",
    description: "Attach briefs, assets and links to the project they belong to.",
    url: "text2task.com/dashboard/projects/…",
    shotName: "Files and notes",
    image: PRODUCT_SHOTS.files,
    drawn: <FilesPanel />,
  },
  {
    id: "history",
    title: "History you can trust",
    description: "Every change recorded with what changed and when.",
    url: "text2task.com/dashboard/projects/…",
    shotName: "project history",
    image: PRODUCT_SHOTS.history,
    drawn: <HistoryPanel />,
  },
];

/** Features: everything after the first request. Keeps the #features anchor. */
export default function HomepagePostExtractionSection() {
  return (
    <section
      id="features"
      aria-labelledby="homepage-features-heading"
      className="mk-band"
    >
      <div className="mk-container mk-section">
        <div className="mk-section-head">
          <h2 id="homepage-features-heading" className="mk-h2">
            Everything after the first request
          </h2>
          <p className="mk-text">
            Projects, client updates, deadlines and files stay in one workspace.
            Pick a feature to see it in the app.
          </p>
        </div>

        <HomepageShowcaseTabs
          tabs={features.map((feature) => ({
            id: feature.id,
            title: feature.title,
            description: feature.description,
            panel: (
              <>
                <BrowserFrame url={feature.url}>
                  <ZoomableShot
                    triggerLabel={`Open the ${feature.shotName} screenshot full screen`}
                    dialogLabel={`${feature.shotName}, full screen`}
                    image={feature.image}
                    sizes="(max-width: 1023px) 100vw, 760px"
                  >
                    {feature.drawn}
                  </ZoomableShot>
                </BrowserFrame>
                {feature.more ? (
                  <Link
                    href={feature.more.href}
                    className="mk-text-link mk-card-more mk-showcase-learn"
                  >
                    {feature.more.label} <ArrowRightIcon size={13} />
                  </Link>
                ) : null}
              </>
            ),
          }))}
          after={
            <Link
              href="/solutions/freelancer-project-management-software"
              className="mk-text-link mk-card-more mk-showcase-more"
            >
              Explore all features <ArrowRightIcon size={14} />
            </Link>
          }
        />
      </div>
    </section>
  );
}
