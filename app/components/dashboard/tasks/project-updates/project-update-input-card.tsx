"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { Dialog } from "@/app/components/ui/dialog";
import { Button, Card, Textarea } from "@/app/components/ui/primitives";
import type { ProjectUpdateInputV2Props } from "./project-update-ui-types";

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 8000;
const ACCEPT_IMAGES = ["image/png", "image/jpeg", "image/jpg", "image/webp"];

export default function ProjectUpdateInputCard({
  form, isBusy, onRawInputChange, onInputMethodChange, onImageSelected, onRemoveImage, onImageError,
}: ProjectUpdateInputV2Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [enlarged, setEnlarged] = useState(false);
  const selectedImage = form.selectedImage;
  const imageMode = form.inputMethod === "image";

  // A client-share analysis has a verified, read-only source. It never flows into an editable message.
  if (form.analysisResult?.update.source_type === "client_share") {
    return <Card className="tt-round-b-stack">
      <h3 className="tt-heading">Original client message</h3>
      <div className="tt-update-change" role="group" aria-label="Original client message" dir="auto" style={{ whiteSpace: "pre-wrap" }}>
        {form.analysisResult.update.raw_input}
      </div>
    </Card>;
  }

  function accept(file?: File) {
    if (!file || isBusy) return;
    if (!ACCEPT_IMAGES.includes(file.type)) { onImageError("Upload a PNG, JPG, JPEG, or WebP image."); return; }
    if (file.size > MAX_IMAGE_SIZE) { onImageError("This image is too large. Upload images up to 10MB."); return; }
    onImageError(null);
    onImageSelected(file);
  }

  return <Card className="tt-round-b-stack">
    <div className="tt-round-b-actions" role="group" aria-label="Source type">
      <Button variant="secondary" size="sm" disabled={isBusy} aria-pressed={!imageMode} onClick={() => onInputMethodChange("text")}>Text update</Button>
      <Button variant="secondary" size="sm" disabled={isBusy} aria-pressed={imageMode} onClick={() => onInputMethodChange("image")}>Screenshot update</Button>
    </div>
    {!imageMode ? <>
      <Textarea label="Message" rows={8} value={form.rawInput} maxLength={MAX_MESSAGE_LENGTH} disabled={isBusy}
        placeholder="Paste the client’s update…" onChange={event => onRawInputChange(event.target.value)} />
      <small>{form.rawInput.length} / {MAX_MESSAGE_LENGTH}</small>
    </> : <div className="tt-request-drop tt-focus" tabIndex={0}
      onPaste={event => { const file = event.clipboardData.files[0]; if (file) { event.preventDefault(); accept(file); } }}
      onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); accept(event.dataTransfer.files[0]); }}>
      {selectedImage ? <>
        <Button variant="text" aria-label="Enlarge screenshot" onClick={() => setEnlarged(true)}>
          <Image src={selectedImage.previewUrl} alt="Client screenshot" width={500} height={360} unoptimized className="tt-update-preview" />
        </Button>
        <Button variant="secondary" size="sm" disabled={isBusy} onClick={onRemoveImage}>Remove screenshot</Button>
      </> : <strong>Paste a screenshot or drop it here</strong>}
      <Button variant="secondary" size="sm" disabled={isBusy} onClick={() => fileInput.current?.click()}>Browse</Button>
      <input type="file" ref={fileInput} hidden accept={ACCEPT_IMAGES.join(",")} onChange={event => {
        accept(event.target.files?.[0]);
        event.target.value = "";
      }} />
      {form.imageError && <p role="alert" className="tt-round-b-error">{form.imageError}</p>}
    </div>}
    <Dialog open={enlarged && Boolean(selectedImage)} onClose={() => setEnlarged(false)} title="Client screenshot">
      {selectedImage && <Image src={selectedImage.previewUrl} alt="Client screenshot" width={860} height={650} unoptimized className="tt-update-preview" />}
    </Dialog>
  </Card>;
}
