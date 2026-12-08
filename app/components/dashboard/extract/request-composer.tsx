"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { AiActionsMeter } from "@/app/components/ui/ai-actions-meter";
import { Button, Card, Textarea } from "@/app/components/ui/primitives";
import type { AiUsageSummary } from "@/lib/ai/usage-summary";
import type { ExtractionStep } from "@/lib/extraction/extraction-progress";

const allowedImages = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"];
const sample = "Hi! For Sweet Corner Bakery, could you replace the homepage photo, add our holiday menu, and fix the contact form by next Friday? The budget is $500. Thanks, Maya";

const steps = [
  ["reading", "Reading the message"],
  ["tasks", "Finding tasks"],
  ["details", "Checking dates and budget"],
  ["done", "Done"],
] as const;

export function RequestComposer({ text, image, summary, plan, loadingBalance, step, onText, onImage, onRemove, onSubmit, onCancel }: {
  text: string;
  image: { name: string; url: string } | null;
  summary: AiUsageSummary | null;
  plan: "free" | "pro";
  loadingBalance: boolean;
  step: ExtractionStep | null;
  onText: (value: string) => void;
  onImage: (image: File) => void;
  onRemove: () => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const currentIndex = step ? steps.findIndex(([key]) => key === step) : -1;

  function select(file: File) {
    setDragging(false);
    if (step) return;
    if (!allowedImages.includes(file.type)) {
      setError("Choose a PNG, JPG, WebP, or GIF screenshot.");
      return;
    }
    setError("");
    onImage(file);
  }

  return <>
    <header className="tt-round-b-header">
      <div><h1 className="tt-heading">New request</h1>
        <p>Turn a client message into a project and tasks.</p></div>
      <AiActionsMeter summary={summary} plan={plan} loading={loadingBalance} />
    </header>
    <Card className="tt-round-b-stack">
      <form className="tt-round-b-stack" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
        <div className="tt-request-drop" data-dragging={dragging}
          onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); if (!step) setDragging(true); } }}
          onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
          }}
          onDrop={(event) => {
            if (!event.dataTransfer.files.length) return;
            event.preventDefault();
            select(event.dataTransfer.files[0]);
          }}
          onPaste={(event) => {
            const pasted = Array.from(event.clipboardData.files).find((file) => file.type.startsWith("image/"));
            if (!pasted) return;
            event.preventDefault();
            select(pasted);
          }}>
          {image ? <div className="tt-request-attachment">
            <Image src={image.url} alt="Screenshot preview" width={170} height={120} unoptimized />
            <bdi dir="auto">{image.name}</bdi>
            <Button variant="text" size="sm" disabled={Boolean(step)} onClick={onRemove}>Remove</Button>
          </div> : <Textarea label="Client message" rows={6} value={text} disabled={Boolean(step)}
            onChange={(event) => onText(event.target.value)} placeholder="Paste an email, WhatsApp message, brief or revision notes…" />}
          <div className="tt-round-b-actions">
            <span>Paste or drop a screenshot</span>
            <Button variant="secondary" size="sm" disabled={Boolean(step)} onClick={() => fileInput.current?.click()}>Browse</Button>
            <input ref={fileInput} type="file" accept={allowedImages.join(",")} hidden onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) select(file);
              event.target.value = "";
            }} />
          </div>
        </div>
        {error && <p role="alert" className="tt-round-b-error">{error}</p>}
        {step && <div className="tt-request-progress">
          <h2 className="tt-heading" role="status">Analyzing request</h2>
          <ol>{steps.map(([key, label], index) => <li key={key}
            data-state={index < currentIndex || step === "done" ? "done" : index === currentIndex ? "current" : "pending"}
            aria-current={index === currentIndex && step !== "done" ? "step" : undefined}>
            <span aria-hidden="true">{index < currentIndex || step === "done" ? "✓" : "○"}</span>{label}
          </li>)}</ol>
        </div>}
        <div className="tt-round-b-actions">
          <Button type="submit" loading={Boolean(step)} disabled={!image && !text.trim()}>{step ? "Extracting…" : "Extract tasks"}</Button>
          {step ? <Button variant="secondary" onClick={onCancel}>Cancel</Button> :
            <Button variant="text" onClick={() => { onRemove(); onText(sample); setError(""); }}>Try a sample message</Button>}
        </div>
      </form>
    </Card>
  </>;
}
