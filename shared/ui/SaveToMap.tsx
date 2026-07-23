/** "Save to map" button + approval panel.
 *
 * Flow: click → backend proposes concepts (one fast LLM call) → the user
 * unchecks / renames what they don't want → "Add to map" persists it.
 * Nothing reaches the map without explicit approval.
 */

import React, { useEffect, useState } from "react";
import { extractConcepts, saveToMap } from "../api";
import { DEFAULT_BACKEND_URL, MapProposal } from "../types";

type Phase = "idle" | "extracting" | "review" | "saving" | "saved" | "error";

interface ReviewConcept {
  name: string;
  summary: string;
  taught: boolean;
  existing: boolean;
  checked: boolean;
}

export interface SaveToMapProps {
  selection: string;
  explanation: string;
  source: string;
  backendUrl?: string;
}

export function SaveToMap({ selection, explanation, source, backendUrl }: SaveToMapProps) {
  const base = backendUrl ?? DEFAULT_BACKEND_URL;
  const [phase, setPhase] = useState<Phase>("idle");
  const [concepts, setConcepts] = useState<ReviewConcept[]>([]);
  const [edges, setEdges] = useState<MapProposal["edges"]>([]);
  const [savedCount, setSavedCount] = useState(0);
  const [error, setError] = useState("");

  // A new/regenerated explanation invalidates any in-progress proposal.
  useEffect(() => {
    setPhase("idle");
  }, [explanation]);

  const begin = async () => {
    setPhase("extracting");
    setError("");
    try {
      const proposal = await extractConcepts({ selection, explanation, source }, base);
      if (!proposal.concepts.length) {
        setError("No concepts could be extracted from this explanation.");
        setPhase("error");
        return;
      }
      setConcepts(proposal.concepts.map((c) => ({ ...c, checked: true })));
      setEdges(proposal.edges);
      setPhase("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Extraction failed.");
      setPhase("error");
    }
  };

  const rename = (index: number, name: string) => {
    setConcepts((prev) => {
      const old = prev[index].name;
      const next = prev.map((c, k) => (k === index ? { ...c, name } : c));
      // Keep edges pointing at the renamed concept.
      setEdges((prevEdges) =>
        prevEdges.map((e) => ({
          ...e,
          source: e.source === old ? name : e.source,
          target: e.target === old ? name : e.target,
        }))
      );
      return next;
    });
  };

  const toggle = (index: number) => {
    setConcepts((prev) => prev.map((c, k) => (k === index ? { ...c, checked: !c.checked } : c)));
  };

  const approve = async () => {
    const kept = concepts.filter((c) => c.checked && c.name.trim());
    if (!kept.length) return;
    setPhase("saving");
    try {
      const keptNames = new Set(kept.map((c) => c.name.trim().toLowerCase()));
      const result = await saveToMap(
        {
          concepts: kept.map(({ name, summary, taught, existing }) => ({
            name: name.trim(),
            summary,
            taught,
            existing,
          })),
          // Edges to unchecked concepts are dropped; edges to concepts already
          // on the map are resolved by the backend.
          edges: edges.filter(
            (e) =>
              keptNames.has(e.source.trim().toLowerCase()) ||
              keptNames.has(e.target.trim().toLowerCase())
          ),
          selection,
          explanation,
          source,
        },
        base
      );
      setSavedCount(result.concepts);
      setPhase("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Saving failed.");
      setPhase("error");
    }
  };

  const button = (
    <button
      type="button"
      className="tutor-ghost-button"
      disabled={phase === "extracting" || phase === "saving"}
      title="Add what you just learned to your knowledge map"
      onClick={phase === "idle" || phase === "error" || phase === "saved" ? begin : undefined}
    >
      {phase === "extracting" ? "✦ Reading…" : phase === "saved" ? "✦ Saved ✓" : "✦ Save to map"}
    </button>
  );

  if (phase === "idle") return button;

  return (
    <>
      {button}
      {phase === "review" || phase === "saving" ? (
        <div className="tutor-map-panel">
          <div className="tutor-map-panel-title">Add to your map?</div>
          {concepts.map((concept, index) => (
            <label className="tutor-map-concept" key={index}>
              <input
                type="checkbox"
                checked={concept.checked}
                disabled={phase === "saving"}
                onChange={() => toggle(index)}
              />
              <input
                type="text"
                className="tutor-map-name"
                value={concept.name}
                disabled={phase === "saving"}
                onChange={(e) => rename(index, e.target.value)}
              />
              {concept.existing && <span className="tutor-map-badge">on map</span>}
              {!concept.taught && <span className="tutor-map-badge gap">gap</span>}
              <span className="tutor-map-summary">{concept.summary}</span>
            </label>
          ))}
          {edges.length > 0 && (
            <div className="tutor-map-edges">
              {edges.map((e, k) => (
                <span key={k}>
                  {e.source} {e.relation === "prerequisite-of" ? "→" : "↔"} {e.target}
                </span>
              ))}
            </div>
          )}
          <div className="tutor-actions">
            <button
              type="button"
              className="tutor-ghost-button"
              disabled={phase === "saving" || !concepts.some((c) => c.checked && c.name.trim())}
              onClick={approve}
            >
              {phase === "saving" ? "Saving…" : "✓ Add to map"}
            </button>
            <button
              type="button"
              className="tutor-ghost-button"
              disabled={phase === "saving"}
              onClick={() => setPhase("idle")}
            >
              ✕ Cancel
            </button>
          </div>
        </div>
      ) : null}
      {phase === "saved" && (
        <div className="tutor-map-panel tutor-map-confirm">
          Added {savedCount} concept{savedCount === 1 ? "" : "s"} ·{" "}
          <a href={`${base}/map`} target="_blank" rel="noreferrer">
            View map ↗
          </a>
        </div>
      )}
      {phase === "error" && (
        <div className="tutor-map-panel tutor-map-confirm tutor-map-error">{error}</div>
      )}
    </>
  );
}
