// Builds the Hours calculator for the data project: src/lib/hoursCalc →
// src/lib/sync/hours/tools/hours.mjs, one dependency-free file the app
// commits to hours/tools/hours.mjs on its next sync. Run `npm run build:cli`
// after changing the Hours math; a test fails while the bundle is stale.
import { build } from "esbuild";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
export const OUT = `${root}src/lib/sync/hours/tools/hours.mjs`;

const HEADER = `// Hours calculator for this data project — see hours/README.md.
// Generated from the Manifest app's Hours code (src/lib/hoursCalc); don't edit:
// the app overwrites this file on its next sync.
// Run with Node 18+: node hours.mjs --help`;

export async function buildCalculator() {
  const res = await build({
    entryPoints: [`${root}src/lib/hoursCalc/cli.js`],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    write: false,
    legalComments: "none",
    banner: { js: HEADER },
    logLevel: "silent",
  });
  return res.outputFiles[0].text;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  fs.writeFileSync(OUT, await buildCalculator());
  console.log(`wrote ${OUT}`);
}
