const steps = [
  {
    title: "Paste or drop",
    description:
      "An email, a WhatsApp message, a note or a screenshot. No inbox to connect.",
  },
  {
    title: "Review the draft",
    description:
      "Tasks, deadline, priority, budget and client, with the source text highlighted next to each decision.",
  },
  {
    title: "Save and keep going",
    description:
      "The project joins your workspace. Later messages become reviewable updates.",
  },
] as const;

/** "How it works": three steps. Keeps the #how-it-works anchor used site-wide. */
export default function HomepageDemoSection() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="homepage-how-heading"
      className="mk-section"
    >
      <div className="mk-container">
        <div className="mk-section-head" data-align="center">
          <h2 id="homepage-how-heading" className="mk-h2">
            The request is already written. Why type it again?
          </h2>
          <p className="mk-text">
            Requests arrive in WhatsApp, email, screenshots and briefs.
            Text2Task reads them for you, so you only check and approve.
          </p>
        </div>

        <ol className="mk-grid mk-plain-list" data-cols="3">
          {steps.map((step, index) => (
            <li key={step.title} className="mk-card">
              <span className="mk-step-number" aria-hidden="true">
                {index + 1}
              </span>
              <h3 className="mk-h3">{step.title}</h3>
              <p className="mk-small">{step.description}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
