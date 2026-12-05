import { openAiCallSignal, recordOpenAiResponseUsage, type AiProviderContext } from "@/lib/ai/provider-usage.server";
import { openai } from "@/lib/openai";
import { z } from "zod";

import { AI_MODELS, promptCacheKey } from "@/lib/ai/model-config.server";
export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

const ImageInstructionExtractionSchema = z.object({
  rawTranscription: z.string().default(""),
  requestedTasks: z.array(z.string()).default([]),
  deadlineMentions: z.array(z.string()).default([]),
  priorityMentions: z.array(z.string()).default([]),
  budgetMentions: z.array(z.string()).default([]),
  clientNotes: z.array(z.string()).default([]),
});

export type ProjectUpdateImageExtraction = z.infer<typeof ImageInstructionExtractionSchema>;

export class ProjectUpdateImageError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ProjectUpdateImageError";
    this.status = status;
  }
}

export function validateProjectUpdateImageFile(file: File) {
  if (file.size <= 0) {
    throw new ProjectUpdateImageError("The uploaded image is empty.", 400);
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new ProjectUpdateImageError(
      "This image is too large. Upload screenshots up to 10MB.",
      413
    );
  }

  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new ProjectUpdateImageError(
      "Unsupported image type. Upload a PNG, JPG, JPEG, WEBP, or GIF screenshot.",
      400
    );
  }
}

function parseJsonFromImageOutput(rawText: string): unknown {
  const trimmed = rawText.trim();

  if (!trimmed) {
    throw new ProjectUpdateImageError(
      "Text2Task could not read a clear client update from this image. Try a clearer screenshot.",
      400
    );
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    // Continue to fence/object extraction below.
  }

  const withoutFence = trimmed
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    return JSON.parse(withoutFence);
  } catch {
    // Continue to object extraction below.
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");

  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new ProjectUpdateImageError(
      "Text2Task could not structure the screenshot. Try a clearer image or crop around the message.",
      502
    );
  }

  return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
}

function cleanInstructionLine(value: string) {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\bwith\s+our\s+new\b/gi, "with new")
    .replace(/\bwith\s+the\s+new\b/gi, "with new")
    .replace(/[.;]+$/g, "")
    .trim();
}

function uniqueNonEmpty(values: string[]) {
  const seen = new Set<string>();

  return values
    .map(cleanInstructionLine)
    .filter((value) => {
      if (!value) return false;

      const key = value.toLowerCase();
      if (seen.has(key)) return false;

      seen.add(key);
      return true;
    });
}

function isWebsiteRoutingClientNote(value: string) {
  const normalized = String(value || "").toLowerCase().replace(/\s+/g, " ");

  return [
    /\bcontact\s+form\b.{0,80}\b(?:send|sends|route|routes|forward|forwards|deliver|delivers|go|goes|email|message|messages|submission|submissions)\b/,
    /\b(?:send|route|forward|deliver)\b.{0,80}\b(?:website\s+)?(?:inquiries|messages|submissions|contact\s+form\s+submissions)\b.{0,40}\bto\b/,
    /\b(?:website\s+)?(?:inquiries|messages|submissions|contact\s+form\s+submissions)\b.{0,80}\b(?:send|route|forward|deliver|go)\b.{0,40}\bto\b/,
    /\bform\s+(?:recipient|recipients|email|emails|destination|destinations|inbox|inboxes)\b/,
    /\bwebsite\s+(?:contact\s+email|inquiry\s+email|inquiries\s+email|inquiry\s+inbox|inquiries\s+inbox|inquiry\s+recipient|inquiries\s+recipient)\b/,
    /\bcontact\s+form\s+email\b/,
    /\breply-?to\s+address\s+for\s+(?:the\s+)?form\b/,
    /\bsupport\s+inbox(?:es)?\b/,
  ].some((pattern) => pattern.test(normalized));
}

export function buildRawInputFromImageExtraction(
  extraction: ProjectUpdateImageExtraction
) {
  const rawTranscription = extraction.rawTranscription.trim();
  const requestedTasks = uniqueNonEmpty(extraction.requestedTasks);
  const deadlineMentions = uniqueNonEmpty(extraction.deadlineMentions);
  const priorityMentions = uniqueNonEmpty(extraction.priorityMentions);
  const budgetMentions = uniqueNonEmpty(extraction.budgetMentions);
  const clientNotes = uniqueNonEmpty(extraction.clientNotes).filter(
    (note) => !isWebsiteRoutingClientNote(note)
  );
  const lines = ["[Image update transcription]"];

  if (rawTranscription) {
    lines.push(rawTranscription.slice(0, 1600));
    lines.push("");
  }

  if (requestedTasks.length > 0) {
    lines.push("Client requested:");
    requestedTasks.forEach((task) => lines.push(`- ${task}`));
  }

  if (deadlineMentions.length > 0) {
    lines.push(`Deadline: ${deadlineMentions.join("; ")}`);
  }

  if (priorityMentions.length > 0) {
    lines.push(`Priority: ${priorityMentions.join("; ")}`);
  }

  if (budgetMentions.length > 0) {
    lines.push(`Budget: ${budgetMentions.join("; ")}`);
  }

  if (clientNotes.length > 0) {
    lines.push("Additional visible context:");
    clientNotes.forEach((note) => lines.push(`- ${note}`));
  }

  return lines.join("\n").slice(0, 4000);
}

export async function extractProjectUpdateImageInstructions(file: File, provider?: AiProviderContext) {
  validateProjectUpdateImageFile(file);

  const bytes = await file.arrayBuffer();
  const base64 = Buffer.from(bytes).toString("base64");
  const dataUrl = `data:${file.type};base64,${base64}`;

  const prompt = [
    "You are Text2Task's screenshot instruction extraction engine for Project Updates.",
    "Read the uploaded image and return a simple, stable JSON extraction of visible client instructions.",
    "The image may be a screenshot of WhatsApp, email, chat, notes, a brief, or a marked-up client request.",
    "",
    "Important:",
    "- This is NOT a new-project extraction task.",
    "- The text will be analyzed against an existing project in a later step.",
    "- Do not create projects.",
    "- Do not create project update audit items.",
    "- Do not classify anything as new_subtask or update_subtask.",
    "- Do not return item types, project_update_items, ids, or audit records.",
    "- Return JSON only. No markdown. No comments. No extra text.",
    "- Do not invent unseen details.",
    "",
    "Output exact shape:",
    "{",
    '  "rawTranscription": "string",',
    '  "requestedTasks": ["string"],',
    '  "deadlineMentions": ["string"],',
    '  "priorityMentions": ["string"],',
    '  "budgetMentions": ["string"],',
    '  "clientNotes": ["string"]',
    "}",
    "",
    "Extraction rules:",
    "- rawTranscription: transcribe the visible client text verbatim, preserving line breaks, sender names, business names, signatures, exact amounts, currency signs, and relative date phrases. Preserve the context words around money such as add, reduce, and new total. Keep any named milestone together with its date. Ignore interface chrome and placeholder labels.",
    "- requestedTasks: each visible requested deliverable, section, task, or work item.",
    "- Treat each requested deliverable/section as a requested task.",
    "- Preserve action wording like add, create, build, update, prepare, include.",
    "- For text like update X with our new Y, requestedTasks should include: Update X with new Y.",
    "- deadlineMentions: deadline changes or deadline text only.",
    "- priorityMentions: urgency/priority clues only.",
    "- budgetMentions: budget/scope money mentions only.",
    "- clientNotes: explicit saved client/contact record details only, such as client name, contact person, phone, email, or clearly labeled client/customer notes.",
    "- Do not put general project instructions, tone, goals, website form routing, or plain Note: lines into clientNotes.",
    "- Do not put website/contact-form recipient emails, support inboxes, website inquiry destinations, form recipients, contact form emails, or reply-to addresses for website forms into clientNotes.",
    "- For text like contact form should send messages to X, requestedTasks should include: Update contact form to send messages to X, and clientNotes should be empty.",
    "- If there are no requested tasks but there are deadline/priority/budget/client detail changes, still return those fields.",
    "- If no useful client update text is visible, return empty strings/arrays.",
    "- Read sender labels attached to the current message and retain the client's self-identification, including business and person names. Do not merge text from adjacent senders into the message or guess names obscured by the image. A client sign-off can appear before or after the body.",
    "- Capture 'add $150', 'cut by $200', and 'new budget is $900' as different quoted instructions. Do not rewrite the first two as totals. Keep a currency sign with its amount, and leave any ambiguous currency as visible.",
    "- For deadline phrases, retain the requested target in the raw text. 'Logo concepts Monday' is distinct from 'the whole project Monday.' A final delivery and an intermediate milestone may both appear. Keep source dates, relative expressions, and the original language so the next step can resolve them.",
    "- Keep links, emoji, and punctuation only where visible. Preserve paragraph separation when it helps identify distinct requests and their senders. A calendar label or chat time is incidental unless the sender refers to it as a deadline.",
    "",
    "Example visible text:",
    "Can you please add a customer reviews section to the homepage, update the service area section with our new locations, and move the project deadline to next Friday? Also mark this as high priority.",
    "",
    "Example JSON:",
    "{",
    '  "rawTranscription": "Can you please add a customer reviews section to the homepage, update the service area section with our new locations, and move the project deadline to next Friday? Also mark this as high priority.",',
    '  "requestedTasks": ["Add customer reviews section to homepage", "Update service area section with new locations"],',
    '  "deadlineMentions": ["next Friday"],',
    '  "priorityMentions": ["high priority"],',
    '  "budgetMentions": [],',
    '  "clientNotes": []',
    "}",
    "",
    "Final check:",
    "- Do not use update_subtask.",
    "- Do not use new_subtask.",
    "- Do not decide whether a task is new or existing.",
    "- Only extract visible instructions into the simple JSON fields above.",
  ].join("\n");

  const signal = openAiCallSignal(provider);
  signal.throwIfAborted();
  const response = await openai.responses.create({
    model: AI_MODELS.analyze_image_ocr,
    ...promptCacheKey("analyze_image_ocr"),
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: prompt },
          {
            type: "input_image",
            image_url: dataUrl,
            detail: "auto",
          },
        ],
      },
    ],
  }, { signal });
  recordOpenAiResponseUsage(provider, AI_MODELS.analyze_image_ocr, response);
  signal.throwIfAborted();

  const text = response.output_text?.trim() ?? "";
  const parsedJson = parseJsonFromImageOutput(text);
  const parsedExtraction = ImageInstructionExtractionSchema.safeParse(parsedJson);

  if (!parsedExtraction.success) {
    throw new ProjectUpdateImageError(
      "Text2Task could not structure the screenshot. Try a clearer image or crop around the message.",
      502
    );
  }

  const extraction = parsedExtraction.data;
  const hasUsefulText =
    extraction.rawTranscription.trim().length > 0 ||
    extraction.requestedTasks.length > 0 ||
    extraction.deadlineMentions.length > 0 ||
    extraction.priorityMentions.length > 0 ||
    extraction.budgetMentions.length > 0 ||
    extraction.clientNotes.length > 0;

  if (!hasUsefulText) {
    throw new ProjectUpdateImageError(
      "Text2Task could not read a clear client update from this image. Try a clearer screenshot.",
      400
    );
  }

  return {
    extraction,
    rawInput: buildRawInputFromImageExtraction(extraction),
  };
}

export async function transcribeProjectUpdateImage(file: File) {
  const result = await extractProjectUpdateImageInstructions(file);

  return result.rawInput;
}
