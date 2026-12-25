#!/usr/bin/env node
// Contact sheets for looking the pictures over, with the markers drawn the
// way the docs place them:
//
//   node scripts/docs/review.mjs out.png [--phone] [--theme dark] name…
//
// --phone shows each picture 350 px wide, as a phone does.
import fs from "node:fs";
import path from "node:path";
import { loadSharp } from "../lib/paths.mjs";
import { OUT } from "./lib.mjs";
const sharp = loadSharp();
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const phone = flag("--phone");
const ti = args.indexOf("--theme"); const theme = ti >= 0 ? args.splice(ti, 2)[1] : null;
const [out, ...names] = args;
const all = JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8"));
const list = names.length ? names.map((n) => all.find((e) => e.name === n)).filter(Boolean) : all;
const cells = [];
for (const e of list) for (const t of theme ? [theme] : ["light", "dark"]) {
  const width = phone ? 350 : e.width / 2, r = phone ? 10 : 11, height = Math.round((e.height / e.width) * width);
  const [fill, ring] = t === "light" ? ["#db2d54", "#fff"] : ["#db2d54", "#0a0a0a"];
  const dots = e.markers.map((m, i) => `<circle cx="${(m.x / 100) * width}" cy="${(m.y / 100) * height}" r="${r + 1}" fill="${fill}" stroke="${ring}" stroke-width="2"/><text x="${(m.x / 100) * width}" y="${(m.y / 100) * height + 4.3}" font-size="12" font-weight="bold" font-family="Roboto" text-anchor="middle" fill="#fff">${i + 1}</text>`).join("");
  const input = await sharp(path.join(OUT, `${t}-${e.name}.webp`)).resize({ width: Math.round(width), height, fit: "fill" }).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="${height}">${dots}</svg>`) }]).png().toBuffer();
  cells.push({ input, width: Math.round(width), height });
}
// Columns filled in turn, each picture into the shortest one.
const cols = phone ? 5 : 2, w = Math.max(...cells.map((c) => c.width)) + 14, tall = Array(cols).fill(0);
for (const c of cells) { const i = tall.indexOf(Math.min(...tall)); c.left = i * w; c.top = tall[i]; tall[i] += c.height + 14; }
await sharp({ create: { width: cols * w, height: Math.max(...tall), channels: 3, background: "#8a8fa0" } }).composite(cells.map(({ input, left, top }) => ({ input, left, top }))).png().toFile(out);
