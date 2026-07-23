/// <reference types="chrome" />
/** The Tutor explanation window (Chrome). Streams from the local backend directly. */

import "katex/dist/katex.min.css";
import React, { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { streamExplanation } from "../../../shared/api";
import { ExplainRequest } from "../../../shared/types";
import { ExplanationView } from "../../../shared/ui/ExplanationView";
import { useTutorSession } from "../../../shared/ui/useTutorSession";

const REQUEST_KEY = "pendingRequest";

function App() {
  const session = useTutorSession();
  const inflight = useRef<AbortController | null>(null);
  const lastRequestAt = useRef(0);
  const depthRef = useRef(session.depth);
  depthRef.current = session.depth;

  const stream = (request: ExplainRequest) => {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;

    void streamExplanation(
      request,
      {
        onChunk: (text) => {
          if (!controller.signal.aborted) session.feed.chunk(text);
        },
        onDone: () => {
          if (!controller.signal.aborted) session.feed.done();
        },
        onError: (message) => {
          if (!controller.signal.aborted) session.feed.error(message);
        },
      },
      undefined,
      controller.signal
    );
  };

  const runInitial = (request: ExplainRequest) => {
    const withDepth = { ...request, depth: depthRef.current };
    session.feed.start(withDepth);
    stream(withDepth);
  };

  useEffect(() => {
    // Pick up the request that opened this window.
    chrome.storage.session.get(REQUEST_KEY).then((stored) => {
      const pending = stored[REQUEST_KEY] as { request: ExplainRequest; at: number } | undefined;
      if (pending && pending.at > lastRequestAt.current) {
        lastRequestAt.current = pending.at;
        runInitial(pending.request);
      }
    });

    // New requests while the window is already open.
    const onMessage = (msg: { type?: string; request?: ExplainRequest }) => {
      if (msg?.type === "explain" && msg.request) {
        lastRequestAt.current = Date.now();
        runInitial(msg.request);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAsk = (question: string) => {
    const request = session.askFollowup(question);
    if (request) stream(request);
  };

  const handleStop = () => {
    inflight.current?.abort();
    session.stop();
  };

  const handleRegenerate = () => {
    const request = session.regenerate();
    if (request) stream(request);
  };

  return (
    <ExplanationView
      main={session.main}
      chat={session.chat}
      depth={session.depth}
      onDepthChange={session.setDepth}
      canAsk={session.canAsk}
      onAsk={handleAsk}
      busy={session.busy}
      onStop={handleStop}
      onRegenerate={handleRegenerate}
      onUpdateMain={session.updateMain}
      source="chrome"
    />
  );
}

createRoot(document.getElementById("root")!).render(<App />);
