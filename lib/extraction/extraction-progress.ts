import { z } from "zod";

export const EXTRACTION_STREAM = "application/x-ndjson";
const progressStep = z.enum(["reading", "tasks", "details", "done"]);
export type ExtractionStep = z.infer<typeof progressStep>;
export type ReportExtractionStep = (step: ExtractionStep) => void;

const frameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("progress"), step: progressStep }),
  z.object({ type: z.literal("result"), status: z.number().int(), data: z.unknown() }),
]);

export async function readExtractionResponse(response: Response, onProgress: ReportExtractionStep) {
  if (!response.headers.get("content-type")?.includes(EXTRACTION_STREAM) || !response.body) {
    const data: unknown = await response.json();
    return { ok: response.ok, data };
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += chunk.value;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const frame = frameSchema.parse(JSON.parse(line));
        if (frame.type === "progress") onProgress(frame.step);
        else return { ok: frame.status >= 200 && frame.status < 300, data: frame.data };
      }
    }
    throw new Error("The analysis ended before returning a result. Please try again.");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
