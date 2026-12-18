"use client";

import { toast, type ExternalToast } from "sonner";

type ToastTone = "info" | "success" | "error";

export function showToast(message: string, tone: ToastTone = "info", options?: ExternalToast) {
  return toast[tone](<span dir="auto">{message}</span>, {
    ...options,
    description: typeof options?.description === "string"
      ? <span dir="auto">{options.description}</span>
      : options?.description,
    className: `tt-toast ${options?.className ?? ""}`,
  });
}

export function dismissToast(id: string | number) {
  toast.dismiss(id);
}
