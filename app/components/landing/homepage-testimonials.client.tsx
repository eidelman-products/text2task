"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";

export type HomepageTestimonial = {
  id: string;
  name: string;
  role: string | null;
  initials: string;
  text: string;
};

type HomepageTestimonialsProps = {
  stories: HomepageTestimonial[];
};

/**
 * One featured quote with name pills. The pills are an ARIA tablist
 * (roving tabindex, arrow keys, Home/End). With a single story the pills
 * are hidden and the quote renders as a plain figure.
 */
export default function HomepageTestimonials({
  stories,
}: HomepageTestimonialsProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();

  if (stories.length === 0) return null;

  const activeIndex = Math.min(selectedIndex, stories.length - 1);
  const active = stories[activeIndex];
  const hasTabs = stories.length > 1;
  const panelId = `${baseId}-panel`;
  const tabId = (index: number) => `${baseId}-tab-${index}`;

  function selectAndFocus(index: number) {
    const next = (index + stories.length) % stories.length;
    setSelectedIndex(next);
    tabRefs.current[next]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        event.preventDefault();
        selectAndFocus(activeIndex + 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        event.preventDefault();
        selectAndFocus(activeIndex - 1);
        break;
      case "Home":
        event.preventDefault();
        selectAndFocus(0);
        break;
      case "End":
        event.preventDefault();
        selectAndFocus(stories.length - 1);
        break;
    }
  }

  const quote = (
    <figure className="mk-stories-figure">
      <svg
        className="mk-stories-mark"
        viewBox="0 0 44 36"
        width="44"
        height="36"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M0 36V22C0 10 6 3 18 0l2 5C13 7 10 12 10 18h8v18H0zm24 0V22C24 10 30 3 42 0l2 5c-7 2-10 7-10 13h8v18H24z"
          fill="currentColor"
        />
      </svg>
      <blockquote className="mk-stories-quote">
        <p>{active.text}</p>
      </blockquote>
      <figcaption className="mk-stories-person">
        <span className="mk-stories-avatar" aria-hidden="true">
          {active.initials}
        </span>
        <span className="mk-stories-meta">
          <span className="mk-stories-name">{active.name}</span>
          {active.role ? (
            <span className="mk-stories-role">{active.role}</span>
          ) : null}
        </span>
      </figcaption>
    </figure>
  );

  if (!hasTabs) {
    return <div className="mk-stories-featured">{quote}</div>;
  }

  return (
    <>
      <div
        className="mk-stories-featured"
        role="tabpanel"
        id={panelId}
        aria-labelledby={tabId(activeIndex)}
        tabIndex={0}
      >
        {quote}
      </div>
      <div
        className="mk-stories-pills"
        role="tablist"
        aria-label="Choose a testimonial"
      >
        {stories.map((story, index) => {
          const selected = index === activeIndex;
          return (
            <button
              key={story.id}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={tabId(index)}
              className="mk-stories-pill"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={() => setSelectedIndex(index)}
              onKeyDown={handleKeyDown}
            >
              {story.name}
            </button>
          );
        })}
      </div>
    </>
  );
}
