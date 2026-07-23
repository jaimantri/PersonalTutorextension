import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const watch = process.argv.includes("--watch");

// Shared code lives outside this package, so make module resolution
// fall back to this package's node_modules (for react/jsx-runtime etc.).
const nodePaths = [path.resolve("node_modules")];

/** @type {import('esbuild').BuildOptions} */
const backgroundConfig = {
  entryPoints: ["src/background.ts"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2020",
  outfile: "dist/background.js",
  sourcemap: true,
};

/** @type {import('esbuild').BuildOptions} */
const windowConfig = {
  entryPoints: ["src/window/index.tsx"],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2020",
  jsx: "automatic",
  nodePaths,
  outfile: "dist/window.js",
  sourcemap: true,
  // KaTeX ships CSS + fonts; emit them next to the bundle.
  loader: { ".woff": "file", ".woff2": "file", ".ttf": "file" },
  assetNames: "[name]",
};

const windowHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="window.css" />
  <link rel="stylesheet" href="styles.css" />
  <title>Tutor</title>
</head>
<body>
  <div id="root"></div>
  <script src="window.js"></script>
</body>
</html>
`;

function copyAssets() {
  fs.mkdirSync("dist", { recursive: true });
  fs.copyFileSync("../shared/ui/styles.css", "dist/styles.css");
  fs.writeFileSync("dist/window.html", windowHtml);
}

if (watch) {
  copyAssets();
  const contexts = await Promise.all([
    esbuild.context(backgroundConfig),
    esbuild.context(windowConfig),
  ]);
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log("watching…");
} else {
  copyAssets();
  await Promise.all([esbuild.build(backgroundConfig), esbuild.build(windowConfig)]);
  console.log("chrome-extension built.");
}
