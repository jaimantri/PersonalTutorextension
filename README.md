# Tutor — Personal AI Coding Tutor (MVP)

Highlight anything in **VS Code** or **Chrome** — code, math problems, concepts, formulas,
error messages, proofs — press a shortcut, and get a structured educational explanation
streamed live into a sidebar (VS Code) or a Tutor window (Chrome). Math problems get
**solved step by step**, code gets a line-by-line breakdown with an execution trace,
errors get cause → fix → prevention.

The tutor adapts its sections to the content (never forcing all of them):

> **What is this? · Core idea · Breakdown · Worked example · Common mistakes · Try it yourself · Go deeper**

Plus:
- **Depth selector** — Quick (2–4 sentences) / Learn (default) / Deep dive
- **Follow-up chat** — ask questions about the explanation right below it
- **Stop / Copy / Edit / Regenerate** on any finished explanation
- **Light/dark theme toggle**, independent of your editor/OS
- **Knowledge map** — approve an explanation to add its concepts to a personal
  graph of what you've learned, browsable at `/map`

## How it works

```
VS Code extension ──┐
                    ├──▶  FastAPI backend (localhost:8000)  ──▶  Gemini (free)
Chrome extension ───┘         POST /explain (SSE stream)          └─ fails over to ─▶ Groq (free)
```

- **Streaming:** sections appear as they're generated (Server-Sent Events).
- **Free LLMs with failover:** Gemini is tried first; if its free-tier quota is hit
  (HTTP 429) or it fails, Groq takes over automatically. Order configurable in `.env`.
- **Tiered by task difficulty:** each request is routed to a fast/standard/smart model
  based on depth and content (heavy math, proofs, or long selections escalate
  automatically) — see `choose_tier()` in `backend/llm.py`.
- **Shortcuts:** `Alt+E` in VS Code, `Alt+Shift+E` in Chrome (Chrome reserves `Alt+E`).
  Right-click → "Explain with Tutor" works in both.

## Folder structure

```
backend/            FastAPI app: app.py, prompt.py, llm.py, models.py, mapping.py, store.py, static/map.html
shared/             TypeScript shared by both extensions: types.ts, api.ts, ui/ (React view + SaveToMap)
vscode-extension/   VS Code extension (sidebar webview)
chrome-extension/   Chrome MV3 extension (popup window)
```

## Setup

Prerequisites: **Python 3.10+**, **Node 18+**, **Chrome 114+**, VS Code 1.85+.

### 1. Backend

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows   (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
copy .env.example .env          # macOS/Linux: cp .env.example .env
```

Get your **free** API keys and put them in `backend/.env`:

- `GEMINI_API_KEY` — https://aistudio.google.com/apikey (free tier: ~10 req/min, ~250 explanations/day)
- `GROQ_API_KEY` — https://console.groq.com/keys (free tier: ~50–70 explanations/day, token-capped)

One key is enough to run; with both you get automatic failover.

Start the server:

```bash
uvicorn app:app --port 8000
```

Quick test (streams the six sections to your terminal):

```bash
curl -N -X POST http://127.0.0.1:8000/explain ^
  -H "Content-Type: application/json" ^
  -d "{\"source\":\"vscode\",\"language\":\"python\",\"selection\":\"def f(x): return x * 2\"}"
```

### 2. VS Code extension (permanent install)

```bash
cd vscode-extension
npm install
npm run build
npx @vscode/vsce package --allow-missing-repository --skip-license
code --install-extension tutor-0.1.0.vsix
```

The extension is now installed in every VS Code window, permanently. Open any code file,
highlight something, press **Alt+E** (or right-click → *Explain with Tutor*). The Tutor
sidebar opens and the explanation streams in.

After changing extension code, re-run the `build` + `package` + `install --force` steps
and reload VS Code. (For quick iteration you can still press F5 inside the
`vscode-extension` folder to launch a throwaway dev window instead.)

### 3. Chrome extension

```bash
cd chrome-extension
npm install
npm run build
```

Then in Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select the `chrome-extension` folder
4. Visit any page (MDN, Stack Overflow, LeetCode…), highlight text, press
   **Alt+Shift+E** (or right-click → *Explain with Tutor*, or click the toolbar icon)

A Tutor window opens and streams the explanation. Triggering again reuses the same window.

> If the shortcut doesn't respond, check `chrome://extensions/shortcuts` — Chrome
> occasionally leaves suggested shortcuts unassigned if another extension claimed them.

## Knowledge map

After an explanation finishes, click **Save to map**. The backend proposes a
few concept nodes and edges (one cheap LLM call) — review them, uncheck or
rename anything, then approve. Nothing is stored until you approve it.

- Concepts you saved are marked "seen"; prerequisites the tutor mentioned but
  never actually taught show up as hollow "gap" nodes — a to-do list of what
  to learn next.
- One shared map across both extensions, browsable anytime at
  `http://127.0.0.1:8000/map` — draggable force-directed graph, click a node
  to see the saved explanations behind it.
- Stored in `backend/tutor.db` (SQLite, gitignored — it's your personal data).

## Configuration

| Where | Setting | Default |
|---|---|---|
| `backend/.env` | `LLM_PROVIDERS` (failover order) | `gemini,groq` |
| `backend/.env` | `GEMINI_MODEL` / `GEMINI_MODEL_FAST` / `GEMINI_MODEL_SMART` | `gemini-flash-latest` / `-flash-lite-latest` / `-pro-latest` |
| `backend/.env` | `GROQ_MODEL` / `GROQ_MODEL_FAST` / `GROQ_MODEL_SMART` | `llama-3.3-70b-versatile` / `llama-3.1-8b-instant` / `openai/gpt-oss-120b` |
| VS Code settings | `tutor.backendUrl` | `http://127.0.0.1:8000` |
| VS Code settings | `tutor.contextLines` (surrounding code sent as context) | `20` |

## Development

- Backend hot reload: `uvicorn app:app --port 8000 --reload`
- Extensions: `npm run watch` in either extension folder rebuilds on save
  (reload the extension in VS Code/Chrome to pick up changes)
- Type checking: `npm run typecheck` in either extension folder

## Troubleshooting

- **"Could not reach the Tutor backend"** — start the backend (`uvicorn app:app --port 8000`).
- **"Save to map" says Not Found** — the backend is running an older build (it doesn't
  hot-reload without `--reload`); stop it and restart after pulling new code.
- **"rate limit / free-tier quota reached" on both providers** — you've exhausted both
  free tiers for the day; quotas reset at midnight (Pacific for Gemini, UTC for Groq).
- **Nothing happens on Alt+E in VS Code** — make sure the editor has focus and text is selected.
- **Chrome: shortcut works but window shows an error on chrome:// pages** — extensions
  can't read selections from Chrome's internal pages; use it on normal websites.
