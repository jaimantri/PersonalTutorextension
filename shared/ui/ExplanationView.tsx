/** The educational-document view shared by the VS Code sidebar and Chrome window. */

import React, { useEffect, useState } from "react";
import { Depth } from "../types";
import { ChatEntry, MainState } from "./useTutorSession";
import { renderMarkdown } from "./markdown";
import { SaveToMap } from "./SaveToMap";

type Theme = "auto" | "light" | "dark";

const THEME_KEY = "tutor-theme";
const THEME_LABEL: Record<Theme, string> = { auto: "◐ Auto", light: "☀ Light", dark: "☾ Dark" };
const THEME_NEXT: Record<Theme, Theme> = { auto: "light", light: "dark", dark: "auto" };

function loadTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    /* storage unavailable — fall back to auto */
  }
  return "auto";
}

/** Cycles auto → light → dark. "Auto" follows the OS / VS Code theme. */
function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(loadTheme);

  useEffect(() => {
    document.body.classList.remove("theme-light", "theme-dark");
    if (theme !== "auto") document.body.classList.add(`theme-${theme}`);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* not persisted, still applied */
    }
  }, [theme]);

  return (
    <button
      type="button"
      className="tutor-ghost-button"
      title="Color theme (auto follows your editor/OS)"
      onClick={() => setTheme(THEME_NEXT[theme])}
    >
      {THEME_LABEL[theme]}
    </button>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API can be unavailable in webviews — fall back to execCommand.
    try {
      const scratch = document.createElement("textarea");
      scratch.value = text;
      scratch.style.position = "fixed";
      scratch.style.opacity = "0";
      document.body.appendChild(scratch);
      scratch.select();
      const ok = document.execCommand("copy");
      scratch.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

interface Section {
  title: string;
  body: string;
}

/** Split streamed markdown into "## Title" sections (tolerant while streaming).
 *  Text before the first heading (or a heading-free answer, e.g. depth=quick)
 *  becomes an untitled section. */
function parseSections(markdown: string): Section[] {
  const sections: Section[] = [];
  const parts = markdown.split(/^##\s+(?!#)/m);

  parts.forEach((part, index) => {
    if (!part.trim()) return;
    if (index === 0) {
      // Everything before the first "## " — a preamble or a heading-free answer.
      sections.push({ title: "", body: part });
      return;
    }
    const newline = part.indexOf("\n");
    if (newline === -1) {
      sections.push({ title: part.trim(), body: "" });
    } else {
      sections.push({ title: part.slice(0, newline).trim(), body: part.slice(newline + 1) });
    }
  });

  return sections;
}

const DEPTHS: { value: Depth; label: string; hint: string }[] = [
  { value: "quick", label: "Quick", hint: "2–4 sentences" },
  { value: "learn", label: "Learn", hint: "normal explanation with example" },
  { value: "deep", label: "Deep dive", hint: "derivations, edge cases, practice" },
];

function Dots() {
  return (
    <span className="tutor-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export interface ExplanationViewProps {
  main: MainState;
  chat: ChatEntry[];
  depth: Depth;
  onDepthChange: (depth: Depth) => void;
  canAsk: boolean;
  onAsk: (question: string) => void;
  busy: boolean;
  onStop: () => void;
  onRegenerate: () => void;
  onUpdateMain: (markdown: string) => void;
  /** Which client this view runs in — recorded on knowledge-map saves. */
  source: "vscode" | "chrome";
  /** Backend base URL for direct calls (knowledge map). */
  backendUrl?: string;
}

export function ExplanationView({
  main,
  chat,
  depth,
  onDepthChange,
  canAsk,
  onAsk,
  busy,
  onStop,
  onRegenerate,
  onUpdateMain,
  source,
  backendUrl,
}: ExplanationViewProps) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const sections = parseSections(main.markdown);

  const submit = () => {
    if (!canAsk || !draft.trim()) return;
    onAsk(draft);
    setDraft("");
  };

  const startEdit = () => {
    setEditDraft(main.markdown);
    setEditing(true);
  };

  const saveEdit = () => {
    onUpdateMain(editDraft);
    setEditing(false);
  };

  const regenerate = () => {
    setEditing(false);
    onRegenerate();
  };

  const copy = async () => {
    if (await copyText(main.markdown)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="tutor">
      <div className="tutor-toolbar">
        <span className="tutor-toolbar-label">Depth</span>
        <div className="tutor-depth" role="group" aria-label="Explanation depth">
          {DEPTHS.map((d) => (
            <button
              key={d.value}
              type="button"
              title={d.hint}
              className={depth === d.value ? "active" : ""}
              onClick={() => onDepthChange(d.value)}
            >
              {d.label}
            </button>
          ))}
        </div>
        <div className="tutor-toolbar-spacer" />
        {busy && (
          <button type="button" className="tutor-stop-button" onClick={onStop}>
            ■ Stop
          </button>
        )}
        <ThemeToggle />
      </div>

      {main.selection && (
        <div className="tutor-selection" title={main.selection}>
          <span className="tutor-selection-label">Explaining</span>
          <code>
            {main.selection.length > 160 ? `${main.selection.slice(0, 160)}…` : main.selection}
          </code>
        </div>
      )}

      {main.status === "idle" && (
        <div className="tutor-hint">
          Highlight some code or text, then press the Tutor shortcut to get an explanation.
          <br />
          <small>Depth applies to the next explanation you request.</small>
        </div>
      )}

      {main.status === "loading" && (
        <div className="tutor-loading">
          <Dots /> Thinking…
        </div>
      )}

      {editing ? (
        <div className="tutor-edit">
          <textarea
            className="tutor-edit-area"
            value={editDraft}
            onChange={(e) => setEditDraft(e.target.value)}
            spellCheck={false}
          />
          <div className="tutor-actions">
            <button type="button" className="tutor-ghost-button" onClick={saveEdit}>
              ✓ Save
            </button>
            <button type="button" className="tutor-ghost-button" onClick={() => setEditing(false)}>
              ✕ Cancel
            </button>
          </div>
        </div>
      ) : (
        sections.map((section, index) => (
          <section className="tutor-section" key={`${index}-${section.title}`}>
            {section.title && <h2>{section.title}</h2>}
            <div className="tutor-section-body">{renderMarkdown(section.body)}</div>
          </section>
        ))
      )}

      {main.status === "streaming" && sections.length > 0 && (
        <div className="tutor-loading tutor-loading-inline">
          <Dots />
        </div>
      )}

      {main.status === "done" && !editing && main.markdown && (
        <div className="tutor-actions">
          <button type="button" className="tutor-ghost-button" onClick={copy}>
            {copied ? "✓ Copied" : "⧉ Copy"}
          </button>
          <button type="button" className="tutor-ghost-button" onClick={startEdit}>
            ✎ Edit
          </button>
          <button
            type="button"
            className="tutor-ghost-button"
            title={`Re-explain at depth "${depth}"`}
            onClick={regenerate}
          >
            ↻ Regenerate
          </button>
          <SaveToMap
            selection={main.selection ?? ""}
            explanation={main.markdown}
            source={source}
            backendUrl={backendUrl}
          />
        </div>
      )}

      {main.status === "error" && (
        <div className="tutor-error" role="alert">
          <strong>Something went wrong</strong>
          <p>{main.error ?? "The explanation failed."}</p>
          <button type="button" className="tutor-ghost-button" onClick={regenerate}>
            ↻ Try again
          </button>
        </div>
      )}

      {(chat.length > 0 || main.status === "done") && (
        <div className="tutor-chat">
          <div className="tutor-chat-divider">Ask a follow-up</div>

          {chat.map((entry, index) => (
            <div className="tutor-chat-turn" key={index}>
              <div className="tutor-chat-question">{entry.question}</div>
              <div className="tutor-chat-answer">
                {entry.status === "loading" ? (
                  <div className="tutor-loading tutor-loading-inline">
                    <Dots />
                  </div>
                ) : (
                  renderMarkdown(entry.answer)
                )}
                {entry.status === "streaming" && (
                  <div className="tutor-loading tutor-loading-inline">
                    <Dots />
                  </div>
                )}
                {entry.status === "error" && (
                  <div className="tutor-error" role="alert">
                    <p>{entry.error ?? "The answer failed."}</p>
                  </div>
                )}
              </div>
            </div>
          ))}

          <div className="tutor-chat-input">
            <textarea
              rows={1}
              placeholder={canAsk ? "Ask anything about this…" : "Wait for the explanation…"}
              value={draft}
              disabled={!canAsk}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <button type="button" disabled={!canAsk || !draft.trim()} onClick={submit}>
              Ask
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
