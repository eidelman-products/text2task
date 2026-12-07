import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Input, Select, Textarea } from "@/app/components/ui/primitives";

type EditorKind = "text" | "email" | "tel" | "date" | "textarea" | "select" | "budget" | "add-task";

export type ProjectEditorSpec = {
  title: string;
  label: string;
  kind: EditorKind;
  value: string;
  currency?: string;
  options?: { value: string; label: string }[];
  required?: boolean;
  onSave: (value: string, other: string) => Promise<void>;
};

export function ProjectDetailEditor({ editor, busy, error, onSave, onCancel }: {
  editor: ProjectEditorSpec;
  busy: boolean;
  error: string;
  onSave: (value: string, other: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(editor.value);
  const [other, setOther] = useState(editor.currency ?? "");
  const form = useRef<HTMLFormElement>(null);
  const currencyOptions = Array.from(new Set(["ILS", "USD", "EUR", "GBP", ...(editor.currency ? [editor.currency] : [])]));
  const isBudget = editor.kind === "budget";
  const isAdding = editor.kind === "add-task";

  useEffect(() => {
    const frame = requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("input, select, textarea")?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(draft.trim(), other);
  }

  return (
    <form ref={form} className="tt-project-panel-form" onSubmit={submit}>
      {editor.kind === "select" ? (
        <Select label={editor.label} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)}>
          {editor.options?.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}
        </Select>
      ) : editor.kind === "textarea" ? (
        <Textarea label={editor.label} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
      ) : (
        <Input label={editor.label} value={draft} disabled={busy} required={editor.required}
          type={isBudget || isAdding ? "text" : editor.kind}
          inputMode={isBudget ? "decimal" : undefined}
          pattern={isBudget ? "[0-9,]+([.][0-9]+)?" : undefined}
          maxLength={isAdding ? 500 : undefined}
          onChange={(event) => setDraft(event.target.value)} />
      )}
      {isBudget && (
        <Select label="Currency" value={other} disabled={busy} onChange={(event) => setOther(event.target.value)}>
          <option value="">No currency</option>
          {currencyOptions.map((code) => <option value={code} key={code}>{code}</option>)}
        </Select>
      )}
      {isAdding && <Input label="Task due date" type="date" value={other} disabled={busy}
        onChange={(event) => setOther(event.target.value)} />}
      {error && <p role="alert" className="tt-project-panel-error">{error}</p>}
      <div className="tt-project-action-buttons">
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button variant="secondary" loading={busy} type="submit">Save</Button>
      </div>
    </form>
  );
}
