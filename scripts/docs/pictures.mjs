#!/usr/bin/env node
// Take the docs pictures from a running rig:
//
//   node scripts/docs/pictures.mjs                      # all, light and dark
//   node scripts/docs/pictures.mjs --only push-on       # the scenes with these pictures
//   node scripts/docs/pictures.mjs --theme dark
//   node scripts/docs/pictures.mjs --instance demo,real # to split the work over machines
//
// Writes <theme>-<name>.webp and manifest.json to DOCS_OUT.
import fs from "node:fs";
import path from "node:path";
import { OUT, launch, manifest, misses } from "./lib.mjs";
import { SCENES } from "./scenes.mjs";

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : null; };
const only = arg("only")?.split(",");
const instances = arg("instance")?.split(",");
const themes = arg("theme") ? [arg("theme")] : ["light", "dark"];
const scenes = SCENES.filter((s) => (!instances || instances.includes(s.instance)) && (!only || s.names.some((n) => only.includes(n))));
const browsers = {};
const jobs = [];
// The long ones first, so the others fill in beside them.
for (const scene of [...scenes].sort((a, b) => !!b.serial - !!a.serial)) {
  const one = (theme) => async () => {
    const browser = await (browsers[scene.instance] ??= launch(scene.instance));
    await scene.run(browser, theme).catch((e) => { misses.push(`${theme} ${scene.names[0]}: ${e.message.split("\n")[0]}`); console.log(`  ! ${theme} ${scene.names[0]}: ${e.message.split("\n")[0]}`); });
  };
  if (scene.serial) jobs.push(async () => { for (const t of themes) await one(t)(); });
  else for (const t of themes) jobs.push(one(t));
}
const next = async () => { for (let j; (j = jobs.shift());) await j(); };
await Promise.all(Array.from({ length: Number(process.env.DOCS_PARALLEL || 7) }, next));
for (const b of Object.values(browsers)) await (await b).close();

// One entry per picture; both themes must agree on size and markers.
const file = path.join(OUT, "manifest.json");
const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
const byName = new Map(old.map((e) => [e.name, e]));
for (const { theme, ...e } of manifest) {
  const seen = manifest.find((m) => m.name === e.name);
  if (seen.width !== e.width || seen.height !== e.height || JSON.stringify(seen.markers) !== JSON.stringify(e.markers)) misses.push(`${e.name}: light and dark differ in size or markers`);
  byName.set(e.name, { name: e.name, light: `light-${e.name}.webp`, dark: `dark-${e.name}.webp`, page: e.page, heading: e.heading, alt: e.alt, width: e.width, height: e.height, markers: e.markers });
}
const order = SCENES.flatMap((s) => s.names);
fs.writeFileSync(file, JSON.stringify([...byName.values()].filter((e) => order.includes(e.name)).sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)), null, 2) + "\n");
console.log(`${manifest.length} files, ${misses.length} misses`);
for (const m of misses) console.log("  -", m);
process.exit(misses.length ? 1 : 0);
