#!/usr/bin/env node
// `files-office`: a spreadsheet from Files open in Collabora Online, on the
// rig's `real` instance. Needs the rig (rig.sh up, seed.mjs) and Collabora as
// `docs-office` on its network:
//
//   docker network disconnect docs-pictures docs-caddy
//   docker network connect --alias mail.example.com --alias ai.example.com --alias office.example.com docs-pictures docs-caddy
//   docker run -d --name docs-office --network docs-pictures --cap-add MKNOD -e DONT_GEN_SSL_CERT=1 -e aliasgroup1=http://docs-real:3000 \
//     -e extra_params="--o:ssl.enable=false --o:ssl.termination=true --o:storage.ssl.enable=false --o:storage.ssl.as_scheme=true --o:home_mode.enable=true --o:welcome.onboarding.enable=false --o:net.frame_ancestors=https://webmail.example.com" collabora/code
//   node scripts/docs/office.mjs
//
// Writes light- and dark-files-office.webp, 1280x720 at 4x (SHOOT_SCALE), to DOCS_OUT.
import path from "node:path";
import { loadChromium, loadSharp } from "../lib/paths.mjs";
import { Admin, HOST, OUT, PORTS, URL_, secrets, sleep } from "./lib.mjs";

const file = path.join(import.meta.dirname, "..", "assets", "Q4 hiring plan.xlsx"), cell = "H10";
const name = path.basename(file);
await (await new Admin("real").signIn()).config({ wopiClientUrl: "https://office.example.com", wopiHostUrl: "http://docs-real:3000" });
const browser = await loadChromium().launch({ args: ["--lang=en-US", "--ignore-certificate-errors", `--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${PORTS.real},MAP mail.example.com:443 127.0.0.1:8500,MAP office.example.com:443 127.0.0.1:8500`] });
for (const theme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: Number(process.env.SHOOT_SCALE || 4), colorScheme: theme, reducedMotion: "reduce", locale: "en-US", timezoneId: "Europe/Berlin", ignoreHTTPSErrors: true });
  await ctx.addInitScript((theme) => { try { localStorage.setItem("theme", theme); localStorage.setItem("theme-storage", JSON.stringify({ state: { theme }, version: 0 })); for (const k of ["bulwark-tour-completed", "tour-completed", "welcome-dismissed", "pwa-install-dismissed"]) localStorage.setItem(k, "true"); } catch { /* storage blocked */ } }, theme);
  const page = await ctx.newPage();
  await page.goto(`${URL_}/login`);
  await page.locator('input[autocomplete="username"], input[name="username"]').first().fill("nora@example.com");
  await page.locator('input[type="password"]').first().fill(secrets().account);
  await page.getByRole("button", { name: "Sign in", exact: true }).first().click();
  await page.locator('[data-tour="nav-files"]:visible').click({ timeout: 40000 });
  await sleep(3000);
  await page.locator('button:visible:has-text("Not now")').first().click({ timeout: 1500 }).catch(() => {});
  const row = page.getByText(name, { exact: true }).first();
  if (theme === "light") { await page.locator('input[type="file"]').first().setInputFiles(file); await page.getByRole("button", { name: /^Replace/ }).first().click({ timeout: 5000 }).catch(() => {}); await row.waitFor({ timeout: 20000 }); await sleep(1500); }
  await sleep(3000);
  await row.dblclick();
  let frame = null;
  for (let i = 0; i < 60 && !frame; i++) { await sleep(1000); frame = page.frames().find((f) => f.url().startsWith("https://office.example.com")); }
  if (!frame) { await page.screenshot({ path: path.join(OUT, "debug", "files-office.png"), scale: "css" }); throw new Error("the editor did not open, see debug/files-office.png"); }
  await frame.locator("#document-canvas, canvas").first().waitFor({ state: "visible", timeout: 60000 }).catch(() => page.screenshot({ path: path.join(OUT, "debug", "files-office.png"), scale: "css" }));
  await sleep(9000);
  // Collabora's own sidebar takes a quarter of the width.
  const side = frame.getByRole("button", { name: /^Sidebar$/ }).first();
  await side.click({ timeout: 4000 }).catch(() => page.mouse.click(1166, 65));
  await sleep(1500);
  // The cell from the name box, so the formula bar has something to show.
  const box = frame.locator("#addressInput input, #addressInput-input, input#addressInput").first();
  await box.fill(cell, { timeout: 5000 }).then(() => box.press("Enter"), () => console.log("  ! name box"));
  await sleep(2500);
  await page.mouse.move(1270, 400);
  await sleep(1000);
  await loadSharp()(await page.screenshot({ type: "png" })).webp({ quality: 82, effort: 6 }).toFile(path.join(OUT, `${theme}-files-office.webp`));
  console.log(`  + ${theme}-files-office.webp`);
  await ctx.close();
}
await browser.close();
