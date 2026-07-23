import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const watch = process.argv.includes("--watch");

// Shared code lives outside this package, so make module resolution
// fall back to this package's node_modules (for react/jsx-runtime etc.).
const nodePaths = [path.resolve("node_modules")];

/** @type {import('esbuild').BuildOptions} */
const extensionConfig = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  external: ["vscode"],
  outfile: "dist/extension.js",
  sourcemap: true,
};

/** @type {import('esbuild').BuildOptions} */
const webviewConfig = {
  entryPoints: ["src/webview/index.tsx"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2020",
  jsx: "automatic",
  nodePaths,
  outfile: "dist/webview.js",
  sourcemap: true,
  // KaTeX ships CSS + fonts; emit them next to the bundle.
  loader: { ".woff": "file", ".woff2": "file", ".ttf": "file" },
  assetNames: "[name]",
};

function copyAssets() {
  fs.mkdirSync("dist", { recursive: true });
  fs.copyFileSync("../shared/ui/styles.css", "dist/styles.css");
}

if (watch) {
  copyAssets();
  const contexts = await Promise.all([
    esbuild.context(extensionConfig),
    esbuild.context(webviewConfig),
  ]);
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log("watching…");
} else {
  copyAssets();
  await Promise.all([esbuild.build(extensionConfig), esbuild.build(webviewConfig)]);
  console.log("vscode-extension built.");
}
