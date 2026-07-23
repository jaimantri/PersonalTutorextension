/// <reference types="chrome" />
/** Tutor background service worker.
 *
 * Captures the selection (context menu, keyboard shortcut, or toolbar click),
 * then opens — or reuses — the Tutor popup window, which streams the
 * explanation from the local backend itself.
 */

import { ExplainRequest } from "../../shared/types";

const MENU_ID = "tutor-explain";
const WINDOW_KEY = "tutorWindowId";
const REQUEST_KEY = "pendingRequest";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: "Explain with Tutor",
    contexts: ["selection"],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.selectionText) return;
  void startExplain(info.selectionText, tab);
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "explain-selection") void explainActiveTabSelection();
});

chrome.action.onClicked.addListener(() => {
  void explainActiveTabSelection();
});

async function explainActiveTabSelection(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) return;

  let selection = "";
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.getSelection()?.toString() ?? "",
    });
    selection = results[0]?.result ?? "";
  } catch {
    // Restricted page (chrome://, Web Store, etc.) — fall through to the notice below.
  }

  if (!selection.trim()) {
    chrome.action.setBadgeText({ text: "!" });
    chrome.action.setTitle({ title: "Tutor: select some text first" });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: "" });
      chrome.action.setTitle({ title: "Explain selection with Tutor" });
    }, 2500);
    return;
  }

  await startExplain(selection, tab);
}

async function startExplain(selection: string, tab?: chrome.tabs.Tab): Promise<void> {
  const request: ExplainRequest = {
    source: "chrome",
    selection,
    page_title: tab?.title ?? "",
    page_url: tab?.url ?? "",
  };

  // The window reads this on load; an already-open window is told directly.
  await chrome.storage.session.set({ [REQUEST_KEY]: { request, at: Date.now() } });

  const existingId = (await chrome.storage.session.get(WINDOW_KEY))[WINDOW_KEY] as
    | number
    | undefined;

  if (existingId !== undefined) {
    try {
      await chrome.windows.update(existingId, { focused: true });
      chrome.runtime.sendMessage({ type: "explain", request }).catch(() => {
        /* window page not listening yet — it will pick the request up from storage */
      });
      return;
    } catch {
      // Window was closed; create a fresh one below.
    }
  }

  const created = await chrome.windows.create({
    url: chrome.runtime.getURL("dist/window.html"),
    type: "popup",
    width: 480,
    height: 720,
  });
  if (created.id !== undefined) {
    await chrome.storage.session.set({ [WINDOW_KEY]: created.id });
  }
}

chrome.windows.onRemoved.addListener(async (windowId) => {
  const stored = (await chrome.storage.session.get(WINDOW_KEY))[WINDOW_KEY];
  if (stored === windowId) await chrome.storage.session.remove(WINDOW_KEY);
});
