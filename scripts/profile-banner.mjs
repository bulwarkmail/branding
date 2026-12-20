#!/usr/bin/env node
/**
 * Render the banner at the top of the GitHub organisation profile
 * (bulwarkmail/.github, profile/banner.png):
 *
 *   node scripts/profile-banner.mjs   # .staging/cards/profile-banner.png, 2560x800
 *
 * Same system as the OG cards and the X header: the flat raspberry field,
 * the white mark and wordmark, the hero heading at regular weight, and the
 * light inbox capture leaving the banner at the right and the bottom.
 * `sync` copies it to social/ here and, with BULWARK_PROFILE set to a
 * checkout of bulwarkmail/.github, to profile/banner.png there.
 */
import path from "node:path";
import { PALETTE, FONT_LINK, dataUri, loadChromium, renderHtml, writePng, markSvg } from "./lib/render.mjs";
import { SHOTS_DIR, CARDS_DIR } from "./lib/paths.mjs";

const W = 1280;
const H = 400;

function html(shot) {
  return `<!doctype html><html><head><meta charset="utf-8">${FONT_LINK}<style>
    html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
    body { position: relative; background: ${PALETTE.rasp}; color: #ffffff;
      font-family: "Hanken Grotesk", system-ui, sans-serif; }
    .text { position: absolute; left: 64px; top: 56px; width: 560px; }
    .brand { display: flex; align-items: center; gap: 14px; font-weight: 600; font-size: 30px; letter-spacing: -0.01em; }
    h1 { margin: 40px 0 0; font-weight: 400; font-size: 56px; line-height: 1.06; letter-spacing: -0.015em; }
    p { margin: 36px 0 0; font-size: 21px; }
    .shot { position: absolute; left: 648px; top: 72px; width: 1000px; height: 563px; overflow: hidden;
      border: 1px solid ${PALETTE.rule}; border-right: 0; border-bottom: 0; box-sizing: border-box; }
    .shot img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: 0 0; }
  </style></head><body>
    <div class="text">
      <div class="brand">${markSvg("#ffffff", 44)}<span>Bulwark</span></div>
      <h1>Webmail for<br>Stalwart Mail Server.</h1>
      <p>Mail, calendar, contacts and files in one browser client.</p>
    </div>
    <div class="shot"><img src="${shot}" alt=""></div>
  </body></html>`;
}

async function main() {
  const browser = await loadChromium().launch();
  const shot = dataUri(path.join(SHOTS_DIR, "light-inbox.webp"));
  const png = await renderHtml(browser, { html: html(shot), width: W, height: H, scale: 2, settle: 1500 });
  const r = writePng(png, path.join(CARDS_DIR, "profile-banner.png"));
  console.log(`  + profile-banner.png ${(r.bytes / 1024).toFixed(0)}KB`);
  await browser.close();
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
