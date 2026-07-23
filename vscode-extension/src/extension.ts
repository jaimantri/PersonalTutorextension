import * as vscode from "vscode";
import { streamExplanation } from "../../shared/api";
import {
  DEFAULT_BACKEND_URL,
  Depth,
  ExplainRequest,
  HostMessage,
  WebviewMessage,
} from "../../shared/types";

/** Provides the Tutor sidebar webview and forwards streamed explanation chunks to it. */
class TutorViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = "tutor.explanationView";

  private view?: vscode.WebviewView;
  private webviewReady = false;
  private queued: HostMessage[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly getBackendUrl: () => string,
    private readonly onWebviewMessage: (msg: WebviewMessage) => void
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.webviewReady = false;

    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist")],
    };
    view.webview.html = this.buildHtml(view.webview);

    view.webview.onDidReceiveMessage((msg: WebviewMessage) => {
      if (msg?.type === "ready") {
        this.webviewReady = true;
        for (const queuedMsg of this.queued) view.webview.postMessage(queuedMsg);
        this.queued = [];
      }
      this.onWebviewMessage(msg);
    });

    view.onDidDispose(() => {
      this.view = undefined;
      this.webviewReady = false;
    });
  }

  post(message: HostMessage): void {
    if (this.view && this.webviewReady) {
      this.view.webview.postMessage(message);
    } else {
      this.queued.push(message);
    }
  }

  private buildHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "dist", "webview.js")
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "dist", "styles.css")
    );
    const bundleCssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "dist", "webview.css")
    );
    // The knowledge-map calls go straight from the webview to the backend,
    // so connect-src must allow it (localhost is exempt from mixed content).
    const backendUrl = this.getBackendUrl().replace(/\/$/, "");
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource}; font-src ${webview.cspSource}; connect-src ${backendUrl};" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta id="tutor-backend" data-url="${backendUrl}" />
  <link rel="stylesheet" href="${bundleCssUri}" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Tutor</title>
</head>
<body class="vscode">
  <div id="root"></div>
  <script src="${scriptUri}"></script>
</body>
</html>`;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  let inflight: AbortController | undefined;
  let currentDepth: Depth = "learn";

  const backendUrl = () =>
    vscode.workspace.getConfiguration("tutor").get<string>("backendUrl", DEFAULT_BACKEND_URL);

  /** Stream one request; `announce` also resets the webview (initial explanations). */
  const runStream = async (request: ExplainRequest, announce: boolean) => {
    inflight?.abort();
    const controller = new AbortController();
    inflight = controller;

    if (announce) provider.post({ type: "start", request });

    await streamExplanation(
      request,
      {
        onChunk: (text) => {
          if (!controller.signal.aborted) provider.post({ type: "chunk", text });
        },
        onDone: () => {
          if (!controller.signal.aborted) provider.post({ type: "done" });
        },
        onError: (message) => {
          if (!controller.signal.aborted) provider.post({ type: "error", message });
        },
      },
      backendUrl(),
      controller.signal
    );
  };

  const provider = new TutorViewProvider(context.extensionUri, backendUrl, (msg) => {
    if (msg?.type === "explain") {
      void runStream(msg.request, false); // webview already shows the pending state
    } else if (msg?.type === "depth") {
      currentDepth = msg.depth;
    } else if (msg?.type === "stop") {
      inflight?.abort(); // the webview already settled its local state
    }
  });

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(TutorViewProvider.viewId, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("tutor.explain", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.selection.isEmpty) {
        vscode.window.showInformationMessage("Tutor: highlight some code first, then try again.");
        return;
      }

      const contextLines = vscode.workspace
        .getConfiguration("tutor")
        .get<number>("contextLines", 20);

      const doc = editor.document;
      const selection = doc.getText(editor.selection);
      const startLine = Math.max(0, editor.selection.start.line - contextLines);
      const endLine = Math.min(doc.lineCount - 1, editor.selection.end.line + contextLines);
      const surrounding = doc.getText(
        new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).text.length)
      );

      const request: ExplainRequest = {
        source: "vscode",
        selection,
        language: doc.languageId,
        context: surrounding,
        depth: currentDepth,
      };

      await vscode.commands.executeCommand(`${TutorViewProvider.viewId}.focus`);
      await runStream(request, true);
    })
  );
}

export function deactivate(): void {}
