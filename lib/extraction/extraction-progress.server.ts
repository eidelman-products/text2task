import "server-only";
import { EXTRACTION_STREAM, type ReportExtractionStep } from "./extraction-progress";

export function respondWithExtractionProgress(
  request: Request,
  run: (signal: AbortSignal, report?: ReportExtractionStep) => Promise<Response>,
) {
  if (request.headers.get("accept") !== EXTRACTION_STREAM) return run(request.signal);

  const disconnected = new AbortController();
  const signal = AbortSignal.any([request.signal, disconnected.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (frame: object) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(frame) + "\n"));
      };
      const report: ReportExtractionStep = (step) => send({ type: "progress", step });
      try {
        report("reading");
        const response = await run(signal, report);
        if (signal.aborted) return;
        const data: unknown = await response.json();
        if (response.ok) report("done");
        send({ type: "result", status: response.status, data });
      } catch {
        send({ type: "result", status: 500, data: { error: "Analysis failed. Please try again." } });
      } finally {
        if (!disconnected.signal.aborted) controller.close();
      }
    },
    cancel() { disconnected.abort(); },
  });
  return new Response(stream, { headers: { "Content-Type": EXTRACTION_STREAM, "Cache-Control": "no-store" } });
}
