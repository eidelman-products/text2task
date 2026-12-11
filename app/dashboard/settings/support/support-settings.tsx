"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Checkbox, Input, Select, Textarea } from "@/app/components/ui/primitives";

type FeedbackFormState = {
  displayName: string;
  roleOrBusinessType: string;
  rating: string;
  feedbackText: string;
  publicPermission: boolean;
};

function getSuggestedDisplayName(email: string | undefined) {
  const clean = (email?.split("@")[0] ?? "").replace(/[._-]+/g, " ").trim();
  if (!clean) return "";
  return clean.split(/\s+/).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

export function SupportSettings({ email }: { email?: string }) {
  const router = useRouter();
  const emptyForm: FeedbackFormState = {
    displayName: getSuggestedDisplayName(email),
    roleOrBusinessType: "",
    rating: "",
    feedbackText: "",
    publicPermission: true,
  };
  const [feedbackForm, setFeedbackForm] = useState<FeedbackFormState>(emptyForm);
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackSuccess, setFeedbackSuccess] = useState("");

  function updateFeedbackField<K extends keyof FeedbackFormState>(field: K, value: FeedbackFormState[K]) {
    setFeedbackForm((current) => ({ ...current, [field]: value }));
    setFeedbackError("");
    setFeedbackSuccess("");
  }

  async function submitFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isSubmittingFeedback) return;

    const cleanDisplayName = feedbackForm.displayName.trim();
    const cleanRole = feedbackForm.roleOrBusinessType.trim();
    const cleanFeedback = feedbackForm.feedbackText.trim();
    const ratingValue = feedbackForm.rating ? Number(feedbackForm.rating) : null;

    if (cleanDisplayName.length < 2) {
      setFeedbackError("Please enter a display name with at least 2 characters.");
      return;
    }

    if (cleanFeedback.length < 20) {
      setFeedbackError("Please write at least 20 characters of feedback.");
      return;
    }

    if (ratingValue !== null && (!Number.isInteger(ratingValue) || ratingValue < 1 || ratingValue > 5)) {
      setFeedbackError("Rating must be between 1 and 5.");
      return;
    }

    try {
      setIsSubmittingFeedback(true);
      setFeedbackError("");
      setFeedbackSuccess("");

      const res = await fetch("/api/customer-stories/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          displayName: cleanDisplayName,
          roleOrBusinessType: cleanRole || null,
          rating: ratingValue,
          feedbackText: cleanFeedback,
          publicPermission: feedbackForm.publicPermission,
        }),
      });

      const data = await res.json();

      if (res.status === 401) {
        router.replace("/login");
        return;
      }

      if (!res.ok) {
        throw new Error(data?.error || "Failed to submit feedback.");
      }

      setFeedbackSuccess(
        data?.message ||
          "Thanks - your feedback was sent for review. If you allowed public display, it may appear after approval."
      );
      setFeedbackForm({ ...emptyForm, displayName: cleanDisplayName });
    } catch (error) {
      console.error(error);
      setFeedbackError((error instanceof Error && error.message) || "Could not submit feedback right now.");
    } finally {
      setIsSubmittingFeedback(false);
    }
  }

  return (
    <>
      <section className="tt-settings-card" aria-labelledby="settings-contact">
        <div className="tt-settings-card-body">
          <div className="tt-settings-row">
            <div>
              <h2 id="settings-contact" className="tt-heading">Contact support</h2>
              <p className="tt-settings-text">Questions about your account, billing or a bug? Send us a message.</p>
              <p className="tt-settings-muted">Or email <a href="mailto:support@text2task.com" className="tt-settings-link tt-focus">support@text2task.com</a></p>
            </div>
            <a href="/contact?from=dashboard" className="tt-button tt-focus tt-settings-button-link" data-variant="secondary">Contact support</a>
          </div>
        </div>
      </section>

      <section className="tt-settings-card" aria-labelledby="settings-feedback">
        <div className="tt-settings-card-head">
          <h2 id="settings-feedback" className="tt-heading">Share your experience</h2>
          <p className="tt-settings-muted">Tell us how Text2Task helps you organize client work. With your permission, approved feedback may appear in Customer stories.</p>
        </div>
        <form onSubmit={submitFeedback}>
          <div className="tt-settings-card-body">
            <div className="tt-settings-fields">
              <Input label="Display name" value={feedbackForm.displayName} maxLength={80} placeholder="Yan E."
                disabled={isSubmittingFeedback} onChange={(event) => updateFeedbackField("displayName", event.target.value)} />
              <Input label="Role or business type" value={feedbackForm.roleOrBusinessType} maxLength={120}
                placeholder="Freelancer, designer, agency owner…" disabled={isSubmittingFeedback}
                onChange={(event) => updateFeedbackField("roleOrBusinessType", event.target.value)} />
            </div>
            <Select label="Rating" value={feedbackForm.rating} disabled={isSubmittingFeedback}
              onChange={(event) => updateFeedbackField("rating", event.target.value)}>
              <option value="">No rating</option>
              <option value="5">5 - Excellent</option>
              <option value="4">4 - Very good</option>
              <option value="3">3 - Good</option>
              <option value="2">2 - Needs work</option>
              <option value="1">1 - Not helpful</option>
            </Select>
            <div className="tt-settings-field">
              <Textarea label="Your feedback" value={feedbackForm.feedbackText} minLength={20} maxLength={1200} rows={6}
                placeholder="Example: Text2Task helps me turn messy client messages into clear projects, tasks, deadlines, and follow-ups…"
                disabled={isSubmittingFeedback} onChange={(event) => updateFeedbackField("feedbackText", event.target.value)} />
              <span className="tt-feedback-count">{feedbackForm.feedbackText.trim().length}/1200 characters</span>
            </div>
            <label className="tt-feedback-permission">
              <Checkbox checked={feedbackForm.publicPermission} disabled={isSubmittingFeedback}
                onChange={(event) => updateFeedbackField("publicPermission", event.target.checked)} />
              <span>I allow Text2Task to display this feedback publicly after approval.</span>
            </label>
            {feedbackError && <p className="tt-settings-notice" role="alert">{feedbackError}</p>}
            {feedbackSuccess && <p className="tt-settings-notice" role="status" data-tone="success">{feedbackSuccess}</p>}
          </div>
          <div className="tt-settings-card-foot">
            <p className="tt-settings-muted">Feedback is reviewed before it appears publicly.</p>
            <Button type="submit" loading={isSubmittingFeedback}>{isSubmittingFeedback ? "Sending…" : "Send feedback"}</Button>
          </div>
        </form>
      </section>
    </>
  );
}
