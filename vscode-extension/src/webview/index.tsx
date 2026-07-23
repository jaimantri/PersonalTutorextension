import "katex/dist/katex.min.css";
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Depth, HostMessage, WebviewMessage } from "../../../shared/types";
import { ExplanationView } from "../../../shared/ui/ExplanationView";
import { useTutorSession } from "../../../shared/ui/useTutorSession";

declare function acquireVsCodeApi(): { postMessage(msg: WebviewMessage): void };

const vscode = acquireVsCodeApi();

// Injected by the extension host so knowledge-map calls hit the right backend.
const backendUrl =
  document.getElementById("tutor-backend")?.getAttribute("data-url") ?? undefined;

function App() {
  const session = useTutorSession();
  const { start, chunk, done, error } = session.feed;

  useEffect(() => {
    const onMessage = (event: MessageEvent<HostMessage>) => {
      const msg = event.data;
      switch (msg.type) {
        case "start":
          start(msg.request);
          break;
        case "chunk":
          chunk(msg.text);
          break;
        case "done":
          done();
          break;
        case "error":
          error(msg.message);
          break;
      }
    };
    window.addEventListener("message", onMessage);
    vscode.postMessage({ type: "ready" });
    return () => window.removeEventListener("message", onMessage);
  }, [start, chunk, done, error]);

  const handleDepth = (depth: Depth) => {
    session.setDepth(depth);
    vscode.postMessage({ type: "depth", depth });
  };

  const handleAsk = (question: string) => {
    const request = session.askFollowup(question);
    if (request) vscode.postMessage({ type: "explain", request });
  };

  const handleStop = () => {
    vscode.postMessage({ type: "stop" });
    session.stop();
  };

  const handleRegenerate = () => {
    const request = session.regenerate();
    if (request) vscode.postMessage({ type: "explain", request });
  };

  return (
    <ExplanationView
      main={session.main}
      chat={session.chat}
      depth={session.depth}
      onDepthChange={handleDepth}
      canAsk={session.canAsk}
      onAsk={handleAsk}
      busy={session.busy}
      onStop={handleStop}
      onRegenerate={handleRegenerate}
      onUpdateMain={session.updateMain}
      source="vscode"
      backendUrl={backendUrl}
    />
  );
}

createRoot(document.getElementById("root")!).render(<App />);
