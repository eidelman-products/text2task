"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type HomepageShowcaseTab = Readonly<{
  id: string;
  title: string;
  description: string;
  panel: ReactNode;
}>;

/**
 * Product showcase tabs. Real ARIA tabs: roving tabindex, arrow keys in both
 * axes (vertical list on desktop, horizontal scroll row on mobile), Home/End.
 * Every panel is server-rendered; inactive ones are `hidden`.
 */
export default function HomepageShowcaseTabs({
  tabs,
  after,
}: Readonly<{ tabs: readonly HomepageShowcaseTab[]; after?: ReactNode }>) {
  const [activeIndex, setActiveIndex] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const tabId = (index: number) => `${baseId}-tab-${index}`;
  const panelId = (index: number) => `${baseId}-panel-${index}`;

  function selectAndFocus(index: number) {
    const next = (index + tabs.length) % tabs.length;
    setActiveIndex(next);
    const node = tabRefs.current[next];
    node?.focus();
    node?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        event.preventDefault();
        selectAndFocus(activeIndex + 1);
        break;
      case "ArrowUp":
      case "ArrowLeft":
        event.preventDefault();
        selectAndFocus(activeIndex - 1);
        break;
      case "Home":
        event.preventDefault();
        selectAndFocus(0);
        break;
      case "End":
        event.preventDefault();
        selectAndFocus(tabs.length - 1);
        break;
    }
  }

  return (
    <div className="mk-showcase">
      <div className="mk-showcase-side">
        <div
          className="mk-showcase-tabs"
          role="tablist"
          aria-label="Product features"
          aria-orientation="vertical"
        >
          {tabs.map((tab, index) => {
            const selected = index === activeIndex;
            return (
              <button
                key={tab.id}
                ref={(node) => {
                  tabRefs.current[index] = node;
                }}
                type="button"
                role="tab"
                id={tabId(index)}
                className="mk-showcase-tab"
                aria-selected={selected}
                aria-controls={panelId(index)}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveIndex(index)}
                onKeyDown={handleKeyDown}
              >
                <span className="mk-showcase-tab-title">{tab.title}</span>
                <span className="mk-showcase-tab-desc">{tab.description}</span>
              </button>
            );
          })}
        </div>
        {after}
      </div>

      <div className="mk-showcase-panels">
        {tabs.map((tab, index) => (
          <div
            key={tab.id}
            role="tabpanel"
            id={panelId(index)}
            aria-labelledby={tabId(index)}
            hidden={index !== activeIndex}
            className="mk-showcase-panel"
          >
            {tab.panel}
          </div>
        ))}
      </div>
    </div>
  );
}
