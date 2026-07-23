/** Shared types between the backend API, VS Code extension, and Chrome extension. */

export type Depth = "quick" | "learn" | "deep";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ExplainRequest {
  source: "vscode" | "chrome";
  selection: string;
  language?: string;
  context?: string;
  page_title?: string;
  page_url?: string;
  depth?: Depth;
  /** Prior conversation turns (first explanation + follow-ups). */
  history?: ChatTurn[];
  /** A follow-up question about the explanation, if any. */
  question?: string;
}

export type ExplanationStatus = "idle" | "loading" | "streaming" | "done" | "error";

/** Messages posted from the VS Code extension host into the webview. */
export type HostMessage =
  | { type: "start"; request: ExplainRequest }
  | { type: "chunk"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };

/** Messages posted from the webview to the VS Code extension host. */
export type WebviewMessage =
  | { type: "ready" }
  | { type: "explain"; request: ExplainRequest }
  | { type: "depth"; depth: Depth }
  | { type: "stop" };

export const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";

/** --- knowledge map --- */

export interface ConceptProposal {
  name: string;
  summary: string;
  /** False for a prerequisite that was mentioned but not explained (gap node). */
  taught: boolean;
  /** Already on the user's map (the save strengthens it instead of duplicating). */
  existing: boolean;
}

export interface EdgeProposal {
  source: string;
  target: string;
  relation: "prerequisite-of" | "related-to";
}

export interface MapProposal {
  concepts: ConceptProposal[];
  edges: EdgeProposal[];
}

export interface ExtractPayload {
  selection: string;
  explanation: string;
  source: string;
}

export interface SaveMapPayload extends MapProposal, ExtractPayload {}
