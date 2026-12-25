#!/usr/bin/env node
// Join the pictures of several machines (pictures.mjs --instance) into one
// folder with one manifest: node scripts/docs/merge.mjs <out> <dir> <dir>…
import fs from "node:fs";
import path from "node:path";
const [out, ...dirs] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const seen = new Map();
for (const dir of dirs) for (const e of JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"))) {
  for (const f of [e.light, e.dark]) fs.copyFileSync(path.join(dir, f), path.join(out, f));
  seen.set(e.name, e);
}
const list = [...seen.values()].sort((a, b) => a.page.localeCompare(b.page));
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(list, null, 2) + "\n");
console.log(`${list.length} pictures in ${out}`);
