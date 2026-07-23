/** Transport-agnostic state for one Tutor session (explanation + follow-up chat).
 *
 * Both the VS Code webview and the Chrome window drive this hook: they call
 * `feed.*` as stream events arrive and `askFollowup()` when the user asks a
 * question. How the request is actually sent (postMessage vs direct fetch)
 * is up to the caller.
 */

import { useCallback, useRef, useState } from "react";
import { ChatTurn, Depth, ExplainRequest, ExplanationStatus } from "../types";

export interface MainState {
  markdown: string;
  status: ExplanationStatus;
  error?: string;
  selection?: string;
}

export interface ChatEntry {
  question: string;
  answer: string;
  status: ExplanationStatus;
  error?: string;
}

export function useTutorSession() {
  const [depth, setDepth] = useState<Depth>("learn");
  const [main, setMain] = useState<MainState>({ markdown: "", status: "idle" });
  const [chat, setChat] = useState<ChatEntry[]>([]);

  const target = useRef<"main" | "chat">("main");
  const request = useRef<ExplainRequest | null>(null);
  const mainMarkdown = useRef("");
  const chatRef = useRef<ChatEntry[]>([]);
  chatRef.current = chat;

  const start = useCallback((req: ExplainRequest) => {
    target.current = "main";
    request.current = req;
    mainMarkdown.current = "";
    setMain({ markdown: "", status: "loading", selection: req.selection });
    setChat([]);
  }, []);

  const chunk = useCallback((text: string) => {
    if (target.current === "main") {
      mainMarkdown.current += text;
      setMain((prev) => ({ ...prev, status: "streaming", markdown: prev.markdown + text }));
    } else {
      setChat((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last) next[next.length - 1] = { ...last, status: "streaming", answer: last.answer + text };
        return next;
      });
    }
  }, []);

  const done = useCallback(() => {
    if (target.current === "main") {
      setMain((prev) => ({ ...prev, status: "done" }));
    } else {
      setChat((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last) next[next.length - 1] = { ...last, status: "done" };
        return next;
      });
    }
  }, []);

  const error = useCallback((message: string) => {
    if (target.current === "main") {
      setMain((prev) => ({ ...prev, status: "error", error: message }));
    } else {
      setChat((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last) next[next.length - 1] = { ...last, status: "error", error: message };
        return next;
      });
    }
  }, []);

  /** Cut off the in-flight response locally; the caller aborts the transport.
   *  Partial text is kept; a response that hasn't produced anything is discarded. */
  const stop = useCallback(() => {
    if (target.current === "main") {
      setMain((prev) => {
        if (prev.status === "loading") return { markdown: "", status: "idle" };
        if (prev.status === "streaming") return { ...prev, status: "done" };
        return prev;
      });
    } else {
      setChat((prev) => {
        const last = prev[prev.length - 1];
        if (!last) return prev;
        if (last.status === "loading") return prev.slice(0, -1);
        if (last.status === "streaming") return [...prev.slice(0, -1), { ...last, status: "done" }];
        return prev;
      });
    }
  }, []);

  /** Replace the main explanation text (user edited it). Follow-ups see the edit. */
  const updateMain = useCallback((markdown: string) => {
    mainMarkdown.current = markdown;
    setMain((prev) => ({ ...prev, markdown }));
  }, []);

  /** Reset to a fresh explanation of the same selection at the current depth
   *  and return the request the caller should send. */
  const regenerate = useCallback((): ExplainRequest | null => {
    const base = request.current;
    if (!base) return null;
    const req: ExplainRequest = { ...base, depth, history: undefined, question: undefined };
    start(req);
    return req;
  }, [depth, start]);

  /** Record the follow-up locally and return the request the caller should send. */
  const askFollowup = useCallback(
    (question: string): ExplainRequest | null => {
      const base = request.current;
      const trimmed = question.trim();
      if (!base || !trimmed) return null;

      const history: ChatTurn[] = [{ role: "assistant", content: mainMarkdown.current }];
      for (const entry of chatRef.current) {
        if (entry.status !== "done") continue; // skip failed/aborted turns
        history.push({ role: "user", content: entry.question });
        history.push({ role: "assistant", content: entry.answer });
      }

      target.current = "chat";
      setChat((prev) => [...prev, { question: trimmed, answer: "", status: "loading" }]);

      return { ...base, depth, history, question: trimmed };
    },
    [depth]
  );

  const lastChat = chat[chat.length - 1];
  const busy =
    main.status === "loading" ||
    main.status === "streaming" ||
    lastChat?.status === "loading" ||
    lastChat?.status === "streaming";
  const canAsk = main.status === "done" && !busy;

  return {
    depth,
    setDepth,
    main,
    chat,
    canAsk,
    busy,
    feed: { start, chunk, done, error },
    askFollowup,
    stop,
    updateMain,
    regenerate,
  };
}
