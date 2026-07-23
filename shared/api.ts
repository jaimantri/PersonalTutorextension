/** Reusable API layer: POST /explain and consume the SSE stream.
 *
 * Works both in the browser (Chrome extension page) and in the VS Code
 * extension host (Node 18+ fetch exposes the same web-stream interface).
 */

import {
  DEFAULT_BACKEND_URL,
  ExplainRequest,
  ExtractPayload,
  MapProposal,
  SaveMapPayload,
} from "./types";

export interface StreamCallbacks {
  onChunk: (text: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

export async function streamExplanation(
  request: ExplainRequest,
  callbacks: StreamCallbacks,
  baseUrl: string = DEFAULT_BACKEND_URL,
  signal?: AbortSignal
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/explain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) return;
    callbacks.onError(
      `Could not reach the Tutor backend at ${baseUrl}. ` +
        `Is it running? (uvicorn app:app --port 8000)`
    );
    return;
  }

  if (!response.ok || !response.body) {
    callbacks.onError(`Backend returned HTTP ${response.status}.`);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;

  const handleEvent = (block: string) => {
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    const data = dataLines.join("\n");
    if (eventName === "done") {
      finished = true;
      callbacks.onDone();
    } else if (eventName === "error") {
      finished = true;
      let message = "The explanation failed.";
      try {
        message = JSON.parse(data).message ?? message;
      } catch {
        /* keep default */
      }
      callbacks.onError(message);
    } else if (data) {
      try {
        const parsed = JSON.parse(data);
        if (typeof parsed.text === "string") callbacks.onChunk(parsed.text);
      } catch {
        /* ignore malformed chunk */
      }
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep: number;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        if (block.trim()) handleEvent(block);
        if (finished) return;
      }
    }
    if (!finished) callbacks.onError("The stream ended unexpectedly.");
  } catch (err) {
    if (signal?.aborted) return;
    if (!finished) callbacks.onError("Connection to the Tutor backend was lost.");
  }
}

/** --- knowledge map --- */

async function postJson<T>(path: string, body: unknown, baseUrl: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(`Could not reach the Tutor backend at ${baseUrl}. Is it running?`);
  }
  if (!response.ok) {
    let detail = `Backend returned HTTP ${response.status}.`;
    try {
      const parsed = await response.json();
      if (typeof parsed.detail === "string") detail = parsed.detail;
    } catch {
      /* keep default */
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

/** Ask the backend to propose concepts for an explanation the user wants to save. */
export function extractConcepts(
  payload: ExtractPayload,
  baseUrl: string = DEFAULT_BACKEND_URL
): Promise<MapProposal> {
  return postJson<MapProposal>("/map/extract", payload, baseUrl);
}

/** Persist the user-approved proposal to the knowledge map. */
export function saveToMap(
  payload: SaveMapPayload,
  baseUrl: string = DEFAULT_BACKEND_URL
): Promise<{ concepts: number; edges: number }> {
  return postJson<{ concepts: number; edges: number }>("/map/save", payload, baseUrl);
}
