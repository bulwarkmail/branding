#!/usr/bin/env node
/**
 * Capture the product screenshots from a running webmail instance.
 *
 *   node scripts/shoot.mjs --flow desktop          # some flows (see FLOWS)
 *   node scripts/shoot.mjs --theme dark            # one theme
 *   node scripts/shoot.mjs --only inbox,viewer     # some shots inside the flows
 *
 * shoot-all.mjs starts the instances (scenarios.mjs) and calls this once per
 * instance with SHOOT_BASE and the flows that instance serves. Captures land
 * in .staging/screenshots as <theme>-<name>.webp, 5120x2880 (1280x720 at
 * 4x); SHOOT_PNG=1 keeps the PNG too. Review them, then `node scripts/sync.mjs`.
 *
 * Every flow signs in once and navigates in-app: a full page load drops the
 * demo session. The clock is pinned (lib/app.mjs pinnedClock) so both themes
 * show the same mail at the same times. Click targets are fixture subjects
 * from the webmail's lib/demo/fixtures; a miss is reported and the run exits
 * non-zero, because a missed click leaves the previous view in the next shot.
 *
 * Flows that show what an organisation set up (its policy, signature,
 * plugins) put the admin session into the browser before "Launch Demo"
 * (SHOOT_ADMIN_COOKIE_FILE, written by shoot-all.mjs): without it the demo
 * only gets the public part of the policy. Flows on other instances read
 * their own base: SHOOT_SETUP_TOKEN (setup wizard), SHOOT_LITE_BASE (Lite).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BASE, DESKTOP, PHONE, Session, launchBrowser, newContext, sleep, withAdmin, adminApi } from "./lib/app.mjs";
import { SHOTS_DIR, ensureDir } from "./lib/paths.mjs";
import { BRANDED_HOST, LOGIN_CONFIGS, WORK_HOST } from "./scenarios.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(here, "assets");

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null; };
const THEMES = (arg("theme") || "all") === "all" ? ["light", "dark"] : [arg("theme")];
const ONLY = arg("only") ? new Set(arg("only").split(",")) : null;
const FLOW_FILTER = arg("flow") ? new Set(arg("flow").split(",")) : null;

const want = (...names) => !ONLY || names.some((n) => ONLY.has(n));

// Fixture anchors (lib/demo/fixtures/emails.ts and friends in the webmail).
const F = {
  invoice: { query: "Invoice 2026-089", row: "Invoice 2026-089" },
  rollbackThread: { query: "Rollback plan", row: "Re: Rollback plan for the Beacon launch" },
  rollbackAlice: { query: "Michael wants a written", row: "Rollback plan for the Beacon launch" },
  invite: { query: "go / no-go review", row: "Invitation: Beacon go" },
  launchPlan: { query: "launch plan v3", row: "Beacon launch plan v3" },
  newsletter: { query: "TechDigest", row: "Issue #231" },
  booking: { query: "Tejo Vista", row: "Hotel Tejo Vista" },
  soak: { query: "Soak test passed", row: "Soak test passed" },
  phishing: "mailbox password expires",
  support: "Beacon add-on: can we go to 100",
  contact: "Alice Johnson",
  pdf: "quarterly-report.pdf",
  signed: { query: "security review", row: "Beacon security review: signed off" },
  coffee: { query: "Coffee before", row: "Coffee before the go/no-go?" },
  eInvoice: { query: "SH-2026-10418", row: "Your invoice SH-2026-10418" },
  flight: { query: "K4TQ9M", row: "Booking confirmed K4TQ9M" },
};

// ── Mail, calendar, contacts, files, settings, Pro: one signed-in session ──
async function desktop(browser, theme) {
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] desktop ${DESKTOP.width}x${DESKTOP.height}@${DESKTOP.scale}`);
  await s.signIn();

  // Inbox with a message open: with nothing selected, demo mode shows a splash.
  if (want("inbox")) {
    await s.mustClick(`text=${F.invoice.row}`, "message with attachments");
    await sleep(3500);
    await s.scrollListTop();
    await s.shoot("inbox");
  }

  // A conversation: the thread rows under the list item, the reply in the pane.
  if (want("viewer")) {
    await s.open(F.rollbackThread.query, F.rollbackThread.row, "threaded conversation");
    await s.shoot("viewer");
  }

  // @mentions in a received mail: the card opens on click.
  if (want("mention-card")) {
    await s.open(F.rollbackAlice.query, F.rollbackAlice.row, "mail with @mentions");
    const link = s.bodyFrame()?.locator('a[href^="mailto:"]:has-text("@Bob")').first();
    if (link && (await link.count().catch(() => 0))) { await link.click().catch(() => {}); await sleep(1500); }
    else s.misses.push("mention link in body");
    await s.shoot("mention-card");
    await s.page.keyboard.press("Escape");
  }

  // Banners: the invitation, the read receipt, unsubscribe, blocked remote content.
  if (want("invite")) { await s.open(F.invite.query, F.invite.row, "calendar invitation"); await s.shoot("invite"); }
  if (want("read-receipt")) { await s.open(F.launchPlan.query, F.launchPlan.row, "read receipt request"); await s.shoot("read-receipt"); }
  if (want("unsubscribe")) { await s.open(F.newsletter.query, F.newsletter.row, "newsletter with List-Unsubscribe"); await s.shoot("unsubscribe"); }
  if (want("external-content")) { await s.open(F.booking.query, F.booking.row, "mail with remote images"); await s.shoot("external-content"); }
  if (want("attachments", "attachment-preview")) {
    await s.open(F.soak.query, F.soak.row, "mail with image and spreadsheet");
    if (want("attachments")) await s.shoot("attachments");
    // The image attachment opens in the preview.
    if (want("attachment-preview") && await s.mustClick("text=beacon-soak-dashboard.png", "image attachment", 4000)) {
      await sleep(3500);
      await s.shoot("attachment-preview");
      await s.page.keyboard.press("Escape");
      await sleep(800);
    }
  }
  await s.clearSearch();

  // Search results and the filter chips.
  if (want("search", "search-filters")) {
    await s.search("Beacon");
    // A result open in the reader; with none, demo mode shows its welcome panel.
    await s.mustClick(`text=${F.support}`, "search result");
    await sleep(2500);
    await s.scrollListTop();
    if (want("search")) await s.shoot("search");
    // The funnel next to the search field is titled "More".
    const filterToggle = 'button[title="More"], button[aria-label*="filter" i], button[title*="filter" i]';
    if (want("search-filters") && await s.mustClick(filterToggle, "advanced search toggle", 3000)) {
      await sleep(1500);
      await s.shoot("search-filters");
      // The panel stays open across views until its toggle closes it.
      await s.mustClick(filterToggle, "close the advanced search", 3000);
      await sleep(800);
    }
    await s.clearSearch();
  }

  // Composer: a new message to Bob with an @mention chip and its card.
  if (want("composer", "composer-mention", "templates")) {
    await s.mustClick('[data-tour="compose-button"]:visible', "compose button");
    await sleep(3000);
    await s.fillComposer({ to: "bob.chen@meridianlabs.example", subject: "Rollback runbook: your two comments" });
    const body = s.page.locator(".ProseMirror").first();
    if (!(await body.count())) s.misses.push("composer editor");
    else {
      // The first paragraph, not the signature island further down.
      await s.page.locator(".ProseMirror > p").first().click().catch(() => body.click());
      await s.page.keyboard.type("Hi Bob,\n\nBoth in. Step 3 now names Ahmed as the dashboard owner, and the signing-key question is gone.\n\n", { delay: 3 });
      await s.page.keyboard.type("@Bo", { delay: 60 });
      await sleep(1200);
      const picked = await s.tryClick('[role="option"]:has-text("Bob"), [data-mention-suggestion]:has-text("Bob"), li:has-text("Bob Chen")', 2500);
      if (!picked) await s.page.keyboard.press("Enter");
      await sleep(600);
      await s.page.keyboard.type(" can you sign off before the review so Alice can send it with the agenda?\n\nNora", { delay: 3 });
      await sleep(800);
      if (want("composer")) await s.shoot("composer");
      if (want("composer-mention")) {
        // A click on the chip opens its card (hovering only marks it clickable).
        const chip = s.page.locator('.ProseMirror [data-mention], .ProseMirror a[href^="mailto:"]').first();
        if (await chip.count()) {
          await chip.click().catch(() => {});
          const card = await s.page.locator('[data-testid="mention-card"]').first().waitFor({ state: "visible", timeout: 4000 }).then(() => true, () => false);
          if (!card) s.misses.push("mention card in composer");
          await sleep(1200);
          await s.shoot("composer-mention", { moveMouse: false });
          // A click into the text closes the card; Escape would close the composer too.
          await s.page.locator(".ProseMirror > p").first().click().catch(() => {});
          await sleep(500);
          await s.page.mouse.move(DESKTOP.width - 6, 6);
        } else s.misses.push("mention chip in composer");
      }
      // The templates menu: in the tools row under the subject.
      if (want("templates") && await s.mustClick('button[aria-label*="emplate" i], button[title*="emplate" i]', "templates button", 3000)) {
        await sleep(1200);
        await s.shoot("templates");
        await s.page.keyboard.press("Escape");
        await sleep(500);
      }
    }
    await s.closeComposer();
  }

  // Folders and views in the sidebar.
  // All accounts: the first choice in the account menu.
  if (want("unified-inbox")) {
    if (await s.mustClick('[data-tour="sidebar"] button:has-text("nora@meridianla"), button:has-text("nora@meridianla")', "account switcher") && await s.mustClick('[data-testid="all-accounts"]', "All accounts in the account menu")) {
      await sleep(3000);
      await s.mustClick(`text=${F.support}`, "message from the shared mailbox in the merged list");
      await sleep(3000);
      await s.scrollListTop();
      await s.shoot("unified-inbox");
      // Back to the account's own folders: pick it in the same menu.
      await s.mustClick('button:has-text("All accounts")', "account menu under All accounts");
      await s.mustClick('[role="menuitem"]:has-text("nora@meridianlabs.example")', "own account in the account menu");
      await sleep(2500);
    }
  }
  if (want("shared-mailbox")) {
    if (await s.openSupportInbox()) {
      await s.mustClick(`text=${F.support}`, "support request");
      await sleep(2500);
      await s.shoot("shared-mailbox");
    }
  }
  if (want("account-switcher")) await accountSwitcher(s);
  if (want("tag")) {
    // Back to the own inbox first: after the shared mailbox the list scope differs.
    await s.ownInbox();
    await s.page.locator('[data-tour="sidebar"]').first().evaluate((el) => { const sc = el.querySelector('[class*="overflow-y"]') || el; sc.scrollTop = sc.scrollHeight; }).catch(() => {});
    await sleep(600);
    if (await s.mustClick('[data-tour="keyword-tags"] >> text=/^Travel$/', "Travel tag")) {
      await sleep(3000);
      await s.mustClick(`text=${F.booking.row}`, "tagged travel mail");
      await sleep(2500);
      await s.shoot("tag");
    }
  }
  if (want("sender-check")) {
    // The tags are at the end of the sidebar: back to its top.
    await s.page.locator('[data-tour="sidebar"]').first().evaluate((el) => { const sc = el.querySelector('[class*="overflow-y"]') || el; sc.scrollTop = 0; }).catch(() => {});
    if (await s.mustClick('[data-tour="sidebar"] >> text=/^Spam$/', "Spam folder")) {
      await sleep(2500);
      await s.mustClick(`text=${F.phishing}`, "phishing mail");
      await sleep(3000);
      await s.shoot("sender-check");
    }
  }
  if (want("scheduled")) {
    if (await s.mustClick('[data-tour="sidebar"] >> text=/^Scheduled$/', "Scheduled folder")) {
      await sleep(2500);
      await s.tryClick("text=Go/no-go prep", 3000);
      await sleep(2500);
      await s.shoot("scheduled");
    }
  }
  await s.ownInbox();

  if (want("shortcuts")) {
    // A message behind the overlay rather than the demo's welcome panel.
    await s.mustClick(`text=${F.invoice.row}`, "message behind the shortcuts");
    await sleep(2000);
    await s.page.keyboard.press("Shift+?");
    await sleep(1500);
    if (await s.page.locator('text=/Keyboard shortcuts/i').first().isVisible().catch(() => false)) await s.shoot("shortcuts");
    else s.misses.push("shortcuts overlay");
    await s.page.keyboard.press("Escape");
    await sleep(600);
  }

  // Calendar
  if (want("calendar", "calendar-week", "calendar-event", "calendar-create", "tasks") && await s.rail("calendar")) {
    if (want("calendar")) await s.shoot("calendar");
    await s.weekView();
    if (want("calendar-week")) await s.shoot("calendar-week");
    if (want("calendar-event")) {
      if (await s.mustClick('[data-calendar-event]:has-text("go / no-go")', "go/no-go event in the week view", 4000)) {
        await sleep(1500);
        await s.shoot("calendar-event");
        await s.page.keyboard.press("Escape");
        await sleep(600);
      }
    }
    if (want("calendar-create")) {
      if (await s.mustClick('button[aria-label="Create event"]', "create event button")) {
        await sleep(2500);
        await s.shoot("calendar-create");
        await s.page.keyboard.press("Escape");
        await sleep(800);
        await s.tryClick('button:has-text("Discard")', 1500);
      }
    }
    if (want("tasks")) {
      if (await s.mustClick("text=/^Tasks$/", "tasks entry")) {
        await sleep(2000);
        await s.shoot("tasks");
      }
    }
  }

  // Contacts
  if (want("contacts-detail", "contact-group", "contacts-new") && await s.rail("contacts")) {
    await s.mustClick(`text=${F.contact}`, "contact with activity");
    await sleep(3000);
    if (want("contacts-detail")) await s.shoot("contacts-detail");
    // The new contact form: name, email and phone, the rest one click away.
    if (want("contacts-new")) {
      if (await s.mustClick('button[aria-label="New"]:visible', "contacts New menu") && await s.mustClick('[role="menuitem"]:has-text("New contact")', "new contact")) {
        await sleep(2000);
        await s.shoot("contacts-new");
        await s.tryClick('button:visible:text-is("Cancel")', 2000);
        await sleep(800);
      }
    }
    if (want("contact-group")) {
      if (await s.mustClick("text=Beacon team", "contact group")) {
        await sleep(2000);
        await s.shoot("contact-group");
      }
    }
  }

  // Files
  if (want("files", "files-documents", "files-grid", "file-preview") && await s.rail("files")) {
    if (want("files")) await s.shoot("files");
    await s.page.locator("text=Documents").first().dblclick({ timeout: 6000 }).catch(() => s.misses.push("Documents folder"));
    await sleep(2500);
    if (want("files-documents")) await s.shoot("files-documents");
    if (want("files-grid")) {
      if (await s.mustClick('button[aria-label*="grid" i], button[title*="grid" i]', "grid view", 3000)) {
        await sleep(1500);
        await s.shoot("files-grid");
        await s.tryClick('button[aria-label*="list" i], button[title*="list" i]', 3000);
      }
    }
    if (want("file-preview")) {
      if (await s.mustClick(`text=${F.pdf}`, "PDF in Documents")) {
        // A click selects the file; its details have the button for the viewer.
        await s.mustClick('button:visible:has-text("Preview")', "Preview in the file's details");
        await sleep(4500);
        await s.shoot("file-preview");
        await s.page.keyboard.press("Escape");
        await sleep(800);
      }
    }
  }

  // Settings: since 1.19.0 sixteen pages in three groups; themes, identities
  // and templates are sections inside them.
  if (want("settings", "settings-appearance", "addresses", "filters", "offline", "backup", "settings-templates", "tabs", "pro", "pro-calendar", "pro-composer", "search-palette") && await s.openSettings()) {
    // Password & sign-in: the docs show it as the account's own panel.
    if (want("settings") && await s.settingsPage("Password & sign-in")) await s.shoot("settings");
    if (want("settings-appearance") && await s.settingsPage("Appearance")) await s.shoot("settings-appearance");
    // The sending addresses with their names and signatures, on Account.
    if (want("addresses") && await s.settingsPage("Account")) {
      if (await s.scrollToSection("addresses", "addresses and signatures")) await s.shoot("addresses");
    }
    if (want("filters") && await s.settingsPage("Filters")) await s.shoot("filters");
    if (want("offline") && await s.settingsPage("Offline")) await s.shoot("offline");
    if (want("backup") && await s.settingsPage("Backup & import")) await s.shoot("backup");
    if (want("settings-templates") && await s.settingsPage("Composing")) {
      if (await s.mustClick('main button:has-text("Manage templates")', "manage templates")) {
        await sleep(2500);
        await s.scrollToTop();
        await s.shoot("settings-templates");
        await s.page.keyboard.press("Escape");
        await sleep(800);
      }
    }

    // Tabs, the third interface layout: its shell takes the standard routes over.
    if (want("tabs", "pro", "pro-calendar", "pro-composer", "search-palette")) await pro(s);
  }

  await ctx.close();
  return s;
}

async function pro(s) {
  if (!(await s.settingsPage("Appearance"))) return;
  await s.scrollToSection("layout", "layout");
  if (!(await s.mustClick('[data-option-value="tabs"]', "tabs as the interface layout"))) return;
  await s.page.locator('[data-pane-strip] [role="tab"]').first().waitFor({ state: "visible", timeout: 30000 }).catch(() => {});
  await sleep(2000);
  // The tour's step that points at the tabs, once per device.
  await s.tryClick('button:has-text("Finish")', 3000);
  if (!((await s.page.locator('[data-pane-strip]').count()) > 0)) { s.misses.push("tabs"); return; }
  // Each app opens as a tab, without a page change.
  for (const label of ["calendar", "contacts", "files"]) { await s.rail(label, 3500, { url: false }); }
  await s.tryClick('[role="tab"]:has-text("Mail")', 4000);
  await sleep(2500);
  if (want("tabs")) {
    // Back to the list, when an earlier capture left a message open.
    await s.page.keyboard.press("Escape");
    await sleep(1000);
    // Two things at once: the list at the left, a message beside it.
    const row = s.page.locator(`[data-tour="email-list"]:visible >> text=${F.rollbackThread.row}`).first();
    await row.click({ button: "right", timeout: 5000 }).catch(() => s.misses.push("message row for the side"));
    // Under "More actions" in the message's menu.
    await s.mustClick('[role="menuitem"]:has-text("More actions")', "More actions in the message's menu");
    if (await s.mustClick('[data-testid="ctx-open-side"]', "open to the side")) {
      await sleep(3000);
      // Beside another pane the welcome box stands over the list.
      await s.tryClick('button:has-text("Got it"):visible', 3000);
      await s.page.mouse.move(DESKTOP.width / 2, DESKTOP.height - 40);
      await s.shoot("tabs", { moveMouse: false });
      await s.page.locator('[data-pane-strip="split"] [data-tab-close]').first().click({ timeout: 3000 }).catch(() => {});
      await sleep(1500);
    }
  }
  await s.page.locator(`text=${F.rollbackThread.row}`).first().click({ timeout: 5000 }).catch(() => {});
  await sleep(3000);
  if (want("pro")) await s.shoot("pro");
  if (want("pro-calendar")) {
    await s.tryClick('[role="tab"]:has-text("Calendar")', 4000);
    await sleep(3000);
    await s.shoot("pro-calendar");
    await s.tryClick('[role="tab"]:has-text("Mail")', 4000);
    await sleep(2000);
  }
  if (want("pro-composer")) {
    await s.page.keyboard.press("c");
    await sleep(3500);
    await s.shoot("pro-composer");
    await s.closeComposer();
  }
  if (want("search-palette")) {
    const opened = (await s.tryClick('[data-tour="nav-search"]', 3000)) || (await s.page.keyboard.press("Control+KeyK").then(() => true).catch(() => false));
    if (opened) {
      await sleep(1500);
      await s.page.keyboard.type("Beacon", { delay: 40 });
      await sleep(4000);
      await s.shoot("search-palette");
      await s.page.keyboard.press("Escape");
    }
  }
}

/** The account switcher: the button at the top of the sidebar shows the address. */
async function accountSwitcher(s, name = "account-switcher") {
  if (await s.mustClick('[data-tour="sidebar"] button:has-text("nora@meridianla"), button:has-text("nora@meridianla")', "account switcher")) {
    await sleep(1200);
    await s.shoot(name);
    await s.page.keyboard.press("Escape");
    await sleep(600);
  }
}

// ── The column list (#262): one-line rows as a table under a header ─────
async function columns(browser, theme) {
  const ctx = await newContext(browser, { theme, settings: { listColumns: true, mailLayout: "horizontal" } });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] columns`);
  await s.signIn();
  await s.mustClick(`text=${F.rollbackThread.row}`, "conversation row");
  await sleep(3000);
  if (want("inbox-columns")) await s.shoot("inbox-columns");
  await ctx.close();
  return s;
}

// ── Phone ─────────────────────────────────────────────────────────────
async function phone(browser, theme) {
  const ctx = await newContext(browser, { theme, size: PHONE });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] phone ${PHONE.width}x${PHONE.height}@${PHONE.scale}`);
  await s.signIn();
  await sleep(2000);
  if (want("phone-inbox")) await s.shoot("phone-inbox");
  await s.mustClick(`text=${F.invoice.row}`, "message on the phone list");
  await sleep(3500);
  if (want("phone-message")) await s.shoot("phone-message");
  await s.page.goBack().catch(() => {});
  await sleep(1500);
  if (want("phone-calendar")) {
    if (await s.mustClick('[data-tour="nav-calendar"], [aria-label="Calendar"], a[href$="/calendar"]', "phone calendar tab", 4000)) {
      await sleep(5000);
      await s.shoot("phone-calendar");
    }
  }
  await ctx.close();
  return s;
}

// ── PWA manifest screenshots: exact pixel sizes, light only ──────────────
async function pwa(browser) {
  if (!want("pwa")) return null;
  const out = path.join(SHOTS_DIR, "pwa");
  ensureDir(out);
  const sessions = [];
  for (const [w, h, mobile] of [[1280, 720, false], [540, 720, true]]) {
    const ctx = await newContext(browser, { theme: "light", size: { width: w, height: h, scale: 1, mobile } });
    const s = new Session(await ctx.newPage(), null, { out });
    console.log(`[pwa] ${w}x${h}`);
    await s.signIn();
    await s.mustClick(`text=${F.invoice.row}`, "message for the manifest shot");
    await sleep(3500);
    await s.shootPng(path.join(out, `screenshot-${w}x${h}.png`));
    await ctx.close();
    sessions.push(s);
  }
  return sessions;
}

// ── Home lab: several accounts, push, plugins and themes ──────────────────
async function homelab(browser, theme) {
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] homelab`);
  // At home the user is the admin: the relay list comes from the full policy.
  if (!(await withAdmin(ctx))) s.misses.push("admin session (SHOOT_ADMIN_COOKIE_FILE)");
  await s.signIn();

  if (want("contacts-import") && await s.rail("contacts")) {
    // The sidebar's New menu has the import.
    if (await s.mustClick('button[aria-label="New"]:visible', "contacts New menu") && await s.mustClick('[role="menuitem"]:has-text("Import contacts")', "contacts import")) {
      await sleep(1500);
      const input = s.page.locator('[role="dialog"] input[type="file"]').first();
      if (await input.count()) {
        await input.setInputFiles(path.join(ASSETS, "contacts-export.vcf"));
        await sleep(2500);
        await s.shoot("contacts-import");
      } else s.misses.push("vCard file input");
      await s.page.keyboard.press("Escape");
      await sleep(800);
    }
  }

  if (want("settings-notifications", "filters-sieve") && await s.openSettings()) {
    if (want("settings-notifications") && await s.settingsPage("Notifications")) {
      await s.showAdvanced();
      // Pick the relay the admin added: the list offers the public one and theirs.
      const relay = s.page.locator('main select:has(option:text-is("Home relay"))').first();
      // The picker waits while the browser's push support is checked.
      for (let i = 0; i < 20 && (await relay.count()) && !(await relay.isEnabled()); i++) await sleep(1000);
      if ((await relay.count()) && (await relay.isEnabled())) { await relay.selectOption({ label: "Home relay" }); await sleep(1000); } else s.misses.push("push relay choice");
      await s.scrollToSection("push", "push notifications");
      await s.shoot("settings-notifications");
    }
    if (want("filters-sieve") && await s.settingsPage("Filters")) {
      // The script editor's row shows with the advanced settings.
      await s.showAdvanced();
      if (await s.mustClick('[data-testid="filter-raw-editor"]', "Sieve editor")) {
        await sleep(1500);
        const editor = s.page.locator('[role="dialog"] textarea, [role="dialog"] .cm-content').first();
        if (await editor.count()) {
          await editor.click();
          await s.page.keyboard.press("Control+A");
          await s.page.keyboard.press("Delete");
          await s.page.keyboard.insertText(fs.readFileSync(path.join(ASSETS, "filters.sieve"), "utf8").replace(/\r\n/g, "\n"));
          await sleep(600);
          await s.tryClick('button:visible:text-is("Check"), button:visible:text-is("Validate")', 2000);
          await sleep(2000);
          await editor.evaluate((el) => { const sc = el.closest(".cm-scroller") || el; sc.scrollTop = 0; el.scrollTop = 0; }).catch(() => {});
          await sleep(500);
          await s.shoot("filters-sieve");
        } else s.misses.push("Sieve editor field");
        await s.mustClick('button:visible:text-is("Cancel")', "close the Sieve editor", 3000);
        // It asks before dropping the edit.
        await s.tryClick('[role="alertdialog"] button:text-is("Discard"), [role="dialog"] button:text-is("Discard")', 2000);
        await sleep(800);
        if (await s.page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible').count()) { await s.page.keyboard.press("Escape"); await sleep(800); }
        await sleep(800);
      }
    }
    await s.backToMail();
  }

  if (want("account-switcher")) {
    // A message in the pane, not the demo's welcome panel.
    await s.mustClick(`text=${F.invoice.row}`, "message behind the switcher");
    await sleep(2500);
    await accountSwitcher(s);
  }
  await ctx.close();

  // Themes from the directory come with the admin session, like every
  // admin-installed extension.
  if (want("themes")) {
    const actx = await newContext(browser, { theme });
    const a = new Session(await actx.newPage(), theme);
    await withAdmin(actx);
    await a.signIn();
    if (await a.openSettings() && await a.settingsPage("Appearance")) {
      await a.scrollToSection("theme", "themes");
      if (await a.mustClick('button:has-text("Show all")', "show all themes", 4000)) {
        await sleep(1200);
        await a.page.locator("text=Bolt").first().evaluate((el) => el.scrollIntoView({ block: "center" })).catch(() => a.misses.push("Bolt theme card"));
        await sleep(1000);
        await a.shoot("themes");
      }
    }
    await actx.close();
    return [s, a];
  }
  return s;
}

// ── Admin console, its own session ────────────────────────────────────
async function adminConsole(browser, theme, shots) {
  const ctx = await newContext(browser, { theme, office: true });
  const s = new Session(await ctx.newPage(), theme);
  if (!(await withAdmin(ctx))) { s.misses.push("admin session (SHOOT_ADMIN_COOKIE_FILE)"); await ctx.close(); return s; }
  await s.page.clock.setFixedTime(new Date());
  // `next dev` compiles the console on its first visit, which can take minutes.
  await s.page.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded", timeout: 240000 });
  await s.page.locator('[data-testid="admin-page-settings"]').first().waitFor({ state: "visible", timeout: 90000 }).catch(() => s.misses.push("admin console"));
  await sleep(3000);
  for (const [name, fn] of shots) {
    if (!want(name)) continue;
    await fn(s);
  }
  await ctx.close();
  return s;
}

const adminShot = (name, page, { section = null, after = null } = {}) => [name, async (s) => {
  if (!(await s.adminPage(page))) return;
  if (section) await s.adminSection(section);
  if (after) await after(s);
  await s.shoot(name);
}];

async function admin(browser, theme) {
  console.log(`[${theme}] admin`);
  return adminConsole(browser, theme, [
    adminShot("admin-plugins", "plugins"),
    adminShot("admin-marketplace", "marketplace", { after: async () => { await sleep(4000); } }),
    adminShot("admin-telemetry", "telemetry"),
    adminShot("admin-updates", "version", { after: async (s) => { await s.mustClick('button:has-text("Check now")', "check for updates", 3000); await sleep(5000); } }),
  ]);
}

// ── Organisation, as the admin set it up ──────────────────────────────
async function orgadmin(browser, theme) {
  console.log(`[${theme}] organisation admin`);
  return adminConsole(browser, theme, [
    // Where /admin opens: Server, with each page's state in the sidebar.
    ["admin-sidebar", async (s) => { await s.scrollToTop(); await s.shoot("admin-sidebar"); }],
    adminShot("admin-policy", "policy", { section: "Locked settings" }),
    adminShot("admin-domains", "organisation"),
    ["admin-domains-effective", async (s) => {
      if (!(await s.adminPage("organisation"))) return;
      await s.adminSection("Effective policy");
      // The user's address and their groups; the page answers as you type.
      const fields = s.page.locator('[data-settings-section="effective"] input');
      if ((await fields.count()) >= 2) {
        await fields.nth(0).fill("nora@meridianlabs.example");
        await fields.nth(1).fill("support@meridianlabs.example");
        await sleep(2500);
        await s.scrollToSection("effective");
        await s.shoot("admin-domains-effective");
        // Typing made the page dirty: clear both, so leaving it asks nothing.
        await fields.nth(0).fill("");
        await fields.nth(1).fill("");
        await sleep(800);
      } else s.misses.push("Effective policy address fields");
    }],
    adminShot("admin-auth", "auth"),
    adminShot("admin-signatures", "org-signatures"),
    adminShot("admin-org-templates", "org-templates"),
    adminShot("admin-security", "org-security", { section: "Sessions" }),
    adminShot("admin-third-party", "org-security", { section: "Third-party traffic" }),
    adminShot("admin-shared-tags", "org-sharing"),
    adminShot("admin-labels", "org-labels"),
    adminShot("admin-notices", "org-notices"),
    adminShot("admin-devices", "org-devices"),
    adminShot("admin-phishing", "org-security", { section: "Phishing reports" }),
    ["admin-send-checks", async (s) => {
      if (!(await s.adminPage("org-security"))) return;
      if (await s.scrollToSection("data-protection", "send checks")) await s.shoot("admin-send-checks");
    }],
    ["admin-branding", async (s) => {
      if (!(await s.adminPage("branding"))) return;
      await s.mustClick(`main button:has-text("${BRANDED_HOST}")`, "branding host scope", 5000);
      await sleep(1500);
      await s.shoot("admin-branding");
    }],
    // Accessibility presets as an admin sets them: the values picked and not
    // yet saved, with the save bar. Discarded afterwards, so nothing else
    // (and no audit entry) changes.
    ["admin-accessibility", async (s) => {
      if (!(await s.adminPage("policy"))) return;
      const sec = s.page.locator('[data-testid="defaults-Accessibility"]');
      if (!(await sec.waitFor({ state: "attached", timeout: 20000 }).then(() => true, () => false))) { s.misses.push("accessibility defaults"); return; }
      await sec.locator('[role="switch"]').first().click().catch(() => s.misses.push("accessibility button preset"));
      const selects = sec.locator("select");
      await selects.nth(0).selectOption({ label: "112.5%" }).catch(() => s.misses.push("text size preset"));
      await selects.nth(1).selectOption({ label: "Atkinson Hyperlegible" }).catch(() => s.misses.push("font preset"));
      await sleep(800);
      await s.scrollToSection("defaults", "defaults");
      await s.shoot("admin-accessibility");
      await s.mustClick('button:visible:text-is("Discard")', "discard the presets", 3000);
      await sleep(800);
      await s.tryClick('[role="alertdialog"] button:text-is("Discard"), [role="dialog"] button:text-is("Discard")', 2000);
      await sleep(800);
    }],
    adminShot("admin-audit-log", "logs"),
  ]);
}

async function org(browser, theme) {
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] organisation`);
  if (!(await withAdmin(ctx))) s.misses.push("admin session (SHOOT_ADMIN_COOKIE_FILE)");
  await s.signIn({ keepAnnouncement: true });

  // The organisation's announcement across the top of mail. Closed after its
  // capture (it is dismissible), so no other capture shows it.
  const strip = s.page.locator('[data-testid="org-announcement"]').first();
  const announced = await strip.waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
  if (want("announcement")) {
    if (announced) {
      await s.mustClick(`text=${F.coffee.row}`, "message under the announcement");
      await sleep(2500);
      await s.shoot("announcement");
    } else s.misses.push("announcement strip");
  }
  if (announced) {
    await s.mustClick('[data-testid="org-announcement-dismiss"]', "close the announcement", 3000);
    await sleep(800);
  }

  // The External label on mail from outside, and the question before a reply leaves.
  if (want("external-mail")) {
    // Comfortable density (locked by the policy) can push the row out of view: search for it.
    await s.open(F.invoice.query, F.invoice.row, "external invoice");
    if (!(await s.page.locator("text=/^External$/").first().isVisible().catch(() => false))) s.misses.push("External label");
    await s.mustClick('button:has-text("Reply")', "reply to the invoice");
    await sleep(2500);
    // Sarah is a contact, and contacts count as known; the accounts address isn't.
    await s.addCc("accounts@designco.example");
    await s.typeBody("Hi Sarah,\n\nThanks, approved. It goes out with Friday's payment run.\n\nNora");
    await s.mustClick('button:visible:text-is("Send")', "send the reply");
    await sleep(1500);
    if (await s.page.locator('[role="alertdialog"], [role="dialog"]').filter({ hasText: /outside|external/i }).first().isVisible().catch(() => false)) await s.shoot("external-mail");
    else s.misses.push("external recipient confirm dialog");
    await s.closeComposer();
    await s.clearSearch();
  }

  // The organisation signature with Nora's details, and the disclaimer below it.
  if (want("composer-org-signature", "classification-label", "templates-org")) {
    await s.mustClick('[data-tour="compose-button"]', "compose button");
    await sleep(3000);
    await s.fillComposer({ to: "priya.sharma@meridianlabs.example", subject: "Beacon budget: the numbers for Thursday" });
    await s.typeBody("Hi Priya,\n\nThe soak test numbers are in. I've put them next to the budget so we can go through both on Thursday.");
    if (want("composer-org-signature")) await s.shoot("composer-org-signature");
    // The classification label chip at the end of the subject line, opened.
    if (want("classification-label")) {
      if (await s.mustClick('[data-testid="composer-classification-trigger"]', "classification label chip", 4000)) {
        await sleep(1200);
        await s.shoot("classification-label");
        await s.page.keyboard.press("Escape");
        await sleep(600);
      }
    }
    if (want("templates-org")) {
      if (await s.mustClick('button[aria-label*="emplate" i], button[title*="emplate" i]', "templates button", 3000)) {
        await sleep(800);
        if (await s.mustClick('[role="menu"] :text("Insert template")', "insert template", 3000)) {
          await sleep(1500);
          const heading = s.page.locator('[role="dialog"] >> text=/^Organisation$/').first();
          if (await heading.count()) { await heading.evaluate((el) => el.scrollIntoView({ block: "start" })); await sleep(800); await s.shoot("templates-org"); }
          else s.misses.push("Organisation section in the template picker");
          await s.page.keyboard.press("Escape");
          await sleep(600);
        }
      }
    }
    await s.closeComposer();
  }

  // A send check: bank details in a message ask before it leaves.
  if (want("send-check")) {
    await s.mustClick('[data-tour="compose-button"]', "compose button");
    await sleep(3000);
    await s.fillComposer({ to: "maria.lopez@meridianlabs.example", subject: "Refund for Lumen Logistics" });
    await s.typeBody("Hi Maria,\n\nPlease refund the double payment to Lumen Logistics:\nDE89 3704 0044 0532 0130 00\n\nThanks,\nNora");
    await s.mustClick('button:visible:text-is("Send")', "send with bank details");
    await sleep(1500);
    const asks = s.page.locator('[role="alertdialog"], [role="dialog"]').filter({ hasText: /bank details/i }).first();
    if (await asks.isVisible().catch(() => false)) {
      await s.shoot("send-check");
      await s.tryClick('[role="alertdialog"] button:text-is("Cancel"), [role="dialog"] button:text-is("Cancel")', 3000);
      await sleep(600);
    } else s.misses.push("send check dialog");
    await s.closeComposer();
  }

  // Report phishing: the question before the report goes to the security desk.
  if (want("phishing-report")) {
    // In Spam, where the demo keeps it; search leaves Spam out.
    await s.mustClick('[data-tour="sidebar"] >> text=/^Spam$/', "Spam folder");
    await sleep(2500);
    await s.mustClick(`text=${F.phishing}`, "phishing mail");
    await sleep(3000);
    if (await s.mustClick('button[aria-label="More actions"]:visible', "reader More actions", 4000)
      && await s.mustClick('[role="menuitem"]:has-text("Report phishing")', "Report phishing in the menu", 4000)) {
      await sleep(1200);
      await s.shoot("phishing-report");
      await s.tryClick('[role="alertdialog"] button:text-is("Cancel"), [role="dialog"] button:text-is("Cancel")', 3000);
      await sleep(600);
    }
    await s.ownInbox();
  }

  // Signed by Alice: the S/MIME plugin's banner.
  if (want("smime-signed")) {
    // The plugin's banner shows the stored check result when it mounts, so
    // the first open says only "Signed message": open another mail and come back.
    await s.ownInbox();
    await s.open(F.signed.query, F.signed.row, "signed message");
    await sleep(3000);
    // The demo signer chains to Meridian Labs' test CA, which a demo session
    // can't get from the admin's plugin settings: Nora trusts the
    // certificate from the details, as a user does once.
    await trustSigner(s);
    await s.open(F.coffee.query, F.coffee.row, "another message");
    if (await s.open(F.signed.query, F.signed.row, "signed message again")) {
      await sleep(3000);
      // The banner is the plugin's own frame.
      let valid = false;
      for (const f of s.page.frames()) if (await f.locator("text=/Valid signature/").count().catch(() => 0)) valid = true;
      if (!valid) s.misses.push("S/MIME valid signature banner");
      // The details stay open from trusting the certificate: fold them.
      for (const f of s.page.frames()) await f.locator("text=Hide certificate details").first().click({ timeout: 1000 }).catch(() => {});
      await sleep(1200);
      await s.shoot("smime-signed");
    }
    await s.clearSearch();
  }

  if (want("recover-deleted") && await s.openSettings()) {
    if (await s.settingsPage("Recover deleted items")) {
      await sleep(2500);
      // Tick the deleted budget mail, then Restore.
      // The first box is "Select all"; the second is the first message (the budget mail).
      await s.page.locator('main input[type="checkbox"]').nth(1).click({ timeout: 5000 }).catch(() => s.misses.push("deleted message checkbox"));
      await sleep(800);
      if (await s.mustClick('main button:visible:has-text("Restore")', "restore a deleted message", 5000)) await sleep(2500);
      await s.shoot("recover-deleted");
    }
    await s.backToMail();
  }

  if (want("settings-locked", "settings-accessibility", "delegates", "shared-tags") && await s.openSettings()) {
    if (want("settings-locked") && await s.settingsPage("Appearance")) {
      await s.scrollToSection("text", "text & motion");
      await s.shoot("settings-locked");
    }
    if (want("delegates") && await s.settingsPage("Sharing")) {
      await sleep(2000);
      await s.shoot("delegates");
    }
    await s.backToMail();
  }

  if (want("shared-tags") && await s.openSupportInbox()) {
    await s.page.locator('[data-tour="sidebar"]').first().evaluate((el) => { const sc = el.querySelector('[class*="overflow-y"]') || el; sc.scrollTop = sc.scrollHeight; }).catch(() => {});
    await sleep(800);
    await s.mustClick(`text=${F.support}`, "support request");
    await sleep(2500);
    await s.shoot("shared-tags");
  }

  // Last: a preset changes the font and spacing everywhere after it.
  if (want("settings-accessibility") && await s.openSettings() && await s.settingsPage("Accessibility")) {
    if (await s.mustClick('main button:has-text("Dyslexia"), main [role="radio"]:has-text("Dyslexia"), main label:has-text("Dyslexia")', "dyslexia preset")) await sleep(2000);
    await s.scrollToSection("presets", "presets");
    // Down to the note that says what the preset changed.
    await s.page.locator("text=/changed \\d+ settings/").first().evaluate((el) => el.scrollIntoView({ block: "center" })).catch(() => s.misses.push("preset summary"));
    await sleep(800);
    await s.shoot("settings-accessibility");
  }

  await ctx.close();
  return s;
}

/** "Trust this certificate" in the S/MIME plugin's banner frame, then confirm. */
async function trustSigner(s) {
  const frame = async (text) => {
    for (const f of s.page.frames()) if (await f.locator(`text=${text}`).count().catch(() => 0)) return f;
    return null;
  };
  const details = await frame("Show certificate details");
  if (!details) { s.misses.push("S/MIME certificate details"); return; }
  await details.locator("text=Show certificate details").first().click().catch(() => {});
  await sleep(1500);
  const trust = await frame("Trust this certificate");
  if (!trust) { s.misses.push("S/MIME Trust this certificate"); return; }
  await trust.locator('button:has-text("Trust this certificate")').first().click().catch(() => s.misses.push("S/MIME trust button"));
  await sleep(1500);
  // The question is the host's dialog (api.ui.confirm), or the plugin's own.
  if (!(await s.tryClick('[role="alertdialog"] button:text-is("Trust"), [role="dialog"] button:text-is("Trust")', 4000))) {
    const confirm = await frame("Trust this certificate?");
    await confirm?.locator('button:text-is("Trust")').first().click().catch(() => {});
  }
  await sleep(2500);
}

// ── Small business: the team's mailbox and calendars ─────────────────────
async function smallbiz(browser, theme) {
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] small business`);
  await s.signIn();

  if (want("shared-mailbox", "shared-mailbox-reply") && await s.openSupportInbox()) {
    await s.mustClick(`text=${F.support}`, "support request");
    await sleep(2500);
    if (want("shared-mailbox")) await s.shoot("shared-mailbox");
    if (want("shared-mailbox-reply")) {
      await s.mustClick('button:has-text("Reply")', "reply from the group");
      await sleep(3000);
      await s.typeBody("Hello Tomás,\n\nYes: the add-on goes to 100 tenants without a new contract. I've raised your limit, and the canary keeps its own five.");
      await s.shoot("shared-mailbox-reply");
      await s.closeComposer();
    }
  }

  if (want("vacation") && await s.openSettings()) {
    if (await s.settingsPage("Out of office")) {
      // The fixture has the reply filled in for the Lisbon trip but off; turn it on.
      await sleep(1500);
      const sw = s.page.locator('main [role="switch"]').first();
      if (await sw.count()) {
        if ((await sw.getAttribute("aria-checked")) !== "true") { await sw.click(); await sleep(1500); }
      } else s.misses.push("out of office switch");
      await s.tryClick('main button:visible:text-is("Save")', 3000);
      await sleep(1500);
      await s.scrollToTop();
      await s.shoot("vacation");
    }
    await s.backToMail();
  }

  if (want("calendar-shared", "calendar-availability") && await s.rail("calendar")) {
    await s.weekView();
    if (want("calendar-shared")) {
      // Only Alice's shared Beacon team calendar: Nora's own ones hidden for
      // the capture, then shown again for the next one.
      const own = ["Work", "Personal", "Birthdays"];
      const toggle = (name) => s.page.locator(`[data-testid="calendar-item"][data-calendar-name="${name}"]`).first().click({ timeout: 4000 }).catch(() => s.misses.push(`calendar toggle ${name}`));
      for (const name of own) await toggle(name);
      await sleep(1500);
      await s.shoot("calendar-shared");
      for (const name of own) await toggle(name);
      await sleep(1200);
    }
    if (want("calendar-availability") && await s.mustClick('button[aria-label="Create event"]', "create event button")) {
      await sleep(2500);
      const title = s.page.locator('[data-tour="event-modal"] input').first();
      if (await title.count()) { await title.fill("Beacon launch retro"); }
      const att = s.page.locator('input[placeholder*="ttendee" i], input[placeholder*="articipant" i], input[placeholder*="Add people" i], input[placeholder*="email" i]').first();
      if (await att.count()) {
        // Picked from the suggestions, so the timeline shows names.
        for (const who of ["Bob Chen", "Alice Johnson", "Priya Sharma"]) {
          await att.click();
          await s.page.keyboard.type(who, { delay: 8 });
          await sleep(1200);
          if (!(await s.tryClick(`[role="option"]:has-text("${who}")`, 3000))) await s.page.keyboard.press("Enter");
          await sleep(1200);
        }
        // Move the event to an afternoon slot, then click the panel's heading
        // so no field keeps focus and the address suggestions close.
        const times = s.page.locator('input[type="time"]');
        if ((await times.count()) >= 2) { await times.nth(0).fill("15:00"); await times.nth(1).fill("16:00"); }
        await s.page.locator("text=Create event").first().click().catch(() => {});
        await sleep(2500);
        // Find a time: More options opens on the day's timeline.
        if (await s.mustClick('[data-testid="find-a-time-link"]', "Find a time", 5000)) {
          await sleep(3000);
          await s.page.locator('[data-testid="scheduling-timeline"]').first().evaluate((el) => el.scrollIntoView({ block: "end" })).catch(() => s.misses.push("free time timeline"));
          await sleep(1000);
          await s.shoot("calendar-availability");
        }
      } else s.misses.push("attendee field");
      await s.page.keyboard.press("Escape");
      await sleep(800);
      await s.tryClick('button:has-text("Discard")', 1500);
    }
  }
  await ctx.close();

  // Plugins the admin uploaded: they need the admin session in the browser.
  if (want("team-inbox", "e-invoice")) {
    const pctx = await newContext(browser, { theme });
    const p = new Session(await pctx.newPage(), theme);
    if (!(await withAdmin(pctx))) p.misses.push("admin session (SHOOT_ADMIN_COOKIE_FILE)");
    await p.signIn();
    // One at a time, so the team inbox capture shows no e-invoice filter.
    if (want("team-inbox")) await p.enablePlugin("Team inbox");
    if (want("team-inbox") && await p.openSupportInbox()) {
      await sleep(3000);
      await p.mustClick(`text=${F.support}`, "support request");
      await sleep(3000);
      await p.shoot("team-inbox");
    }
    if (want("e-invoice")) {
      await p.enablePlugin("E-Invoices");
      await p.ownInbox();
      if (await p.open(F.eInvoice.query, F.eInvoice.row, "e-invoice mail")) {
        await sleep(4000);
        // "Show invoice" is in the plugin's banner frame.
        let shown = false;
        for (const f of p.page.frames()) {
          const b = f.getByRole("button", { name: "Show invoice" });
          if (await b.count().catch(() => 0)) { await b.first().click().catch(() => {}); shown = true; break; }
        }
        if (!shown) p.misses.push("Show invoice button");
        await sleep(3500);
        await p.shoot("e-invoice");
        await p.page.keyboard.press("Escape");
      }
      await p.clearSearch();
    }
    await pctx.close();
    return [s, p];
  }
  return s;
}

// ── Team mailboxes: notes, mentions and assignment in Support ────────────
// The team instance turns team mailboxes on for the Support group. Its notes
// (lib/demo/fixtures/team-notes.ts) are Bob's and Alice's on Tomás's
// question, with Bob mentioning Nora, and Bob's on the departed employee's
// login. The policy's group scope needs the admin session in the browser.
async function team(browser, theme) {
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] team mailboxes`);
  if (!(await withAdmin(ctx))) s.misses.push("admin session (SHOOT_ADMIN_COOKIE_FILE)");
  await s.signIn();
  if (want("team-mailbox-notes", "team-mailbox-mention", "team-mailbox-assign") && await s.openSupportInbox()) {
    await sleep(2500);
    await s.mustClick(`text=${F.support}`, "support request");
    const line = s.page.locator("[data-team-note-field] textarea").first();
    await line.waitFor({ state: "visible", timeout: 20000 }).catch(() => s.misses.push("team note line"));
    await sleep(2500);
    // The notes under the message, with the message's text above them (the
    // line under the subject is in the assign shot).
    // Only the message's own scroll area moves: scrollIntoView would also
    // shift the reader's clipped outer box and cut the subject off.
    await s.page.locator("text=Only your team sees this").first().evaluate((el) => {
      let p = el.parentElement;
      while (p && !(p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
      if (p) p.scrollTop += el.getBoundingClientRect().top - p.getBoundingClientRect().top - 40;
    }).catch(() => s.misses.push("team notes heading"));
    await sleep(1200);
    if (want("team-mailbox-notes")) await s.shoot("team-mailbox-notes");
    if (want("team-mailbox-mention")) {
      await line.click().catch(() => s.misses.push("note line"));
      await sleep(800);
      await s.page.keyboard.type("Raised to 100 and sent Tom\u00e1s the new PO. @Al", { delay: 12 });
      await sleep(1500);
      await s.shoot("team-mailbox-mention");
      // Leave nothing behind: empty the line, then leave it.
      await s.page.keyboard.press("Control+A");
      await s.page.keyboard.press("Backspace");
      await s.page.keyboard.press("Escape");
      await s.page.keyboard.press("Escape");
      await sleep(800);
    }
    if (want("team-mailbox-assign")) {
      // Lena's address change is nobody's yet: Assign to… from the line under
      // its subject, with two people ticked.
      await s.mustClick('[data-tour="email-list"] >> text=Invoice address change', "Invoice address change row");
      await sleep(2000);
      if (await s.mustClick('[data-testid="team-line-assign"]', "Assign in the line under the subject")) {
        await sleep(1000);
        // The anchored popover (a multi-select list) on a desktop, the dialog on a phone.
        const list = s.page.locator('[role="listbox"][aria-multiselectable="true"]:visible, [data-testid="team-assign-dialog"]').first();
        for (const name of ["Bob", "Nora"]) {
          await list.getByRole("option").filter({ hasText: name }).first().click({ timeout: 5000 }).catch(() => s.misses.push(`${name} in Assign to`));
          await sleep(300);
        }
        // The note at the bottom ("Assigned to you") goes by itself.
        await s.page.getByText("Assigned to you", { exact: true }).last().waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
        await sleep(800);
        await s.shoot("team-mailbox-assign", { moveMouse: false });
        await s.page.keyboard.press("Escape");
        await sleep(800);
      }
    }
  }
  await ctx.close();

  // The switch in the admin console, on for the Support team's scope.
  const a = await adminConsole(browser, theme, [
    ["admin-team-mailboxes", async (s) => {
      if (!(await s.adminPage("org-team-mailboxes"))) return;
      await s.mustClick('main button:has-text("Support team")', "Support team scope", 5000);
      await sleep(1500);
      await s.shoot("admin-team-mailboxes");
    }],
  ]);
  return [s, a];
}

// ── Booking cards: a flight confirmation with schema.org markup ──────────
// Tagus Air's mail (lib/demo/fixtures/travel.ts) carries a FlightReservation
// and a verified sender, so the card shows above the message. Opened from
// the inbox, where it is yesterday's mail; search only if the row is out of
// view.
async function bookingCards(browser, theme) {
  if (!want("booking-cards")) return null;
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] booking cards`);
  await s.signIn();
  const opened = (await s.tryClick(`text=${F.flight.row}`, 4000)) || (await s.open(F.flight.query, F.flight.row, "flight booking with markup"));
  if (opened) {
    // The flight card waits for the airport time-zone table.
    const card = s.page.locator('[data-testid="structured-mail-card"][data-kind="flight"]').first();
    if (await card.waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false)) {
      await sleep(2000);
      await s.scrollListTop();
      await s.shoot("booking-cards");
    } else s.misses.push("flight card above the booking mail");
  }
  await ctx.close();
  return s;
}

// ── The demo's own login page, before "Launch Demo" ──────────────────────
async function demologin(browser, theme) {
  if (!want("demo-login")) return null;
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] demo login`);
  await s.page.clock.setFixedTime(new Date());
  await s.page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  if (await s.page.locator('button:has-text("Launch Demo")').first().waitFor({ state: "visible", timeout: 120000 }).then(() => true).catch(() => false)) {
    await sleep(2500);
    await s.shoot("demo-login", { allowLogin: true });
  } else s.misses.push("Launch Demo button");
  await ctx.close();
  return s;
}

// ── Login pages: a server with demo mode off ─────────────────────────────
async function login(browser, theme) {
  const api = await adminApi();
  if (!api) { console.log(`[${theme}] login skipped (no admin session for the non-demo instance)`); return null; }
  const port = new URL(BASE).port;
  const sessions = [];
  const page = async (name, host, config, { user = "" } = {}) => {
    if (!want(name)) return;
    await api.patchConfig(config);
    const ctx = await newContext(browser, { theme });
    const s = new Session(await ctx.newPage(), theme);
    console.log(`[${theme}] ${name} at ${host}`);
    await s.page.clock.setFixedTime(new Date());
    await s.page.goto(`http://${host}:${port}/login`, { waitUntil: "domcontentloaded" });
    await s.page.locator('input[type="password"], button:has-text("Sign in")').first().waitFor({ state: "visible", timeout: 60000 }).catch(() => s.misses.push(`${name} form`));
    await sleep(2500);
    if (user) {
      const field = s.page.locator('input[type="email"], input[name="username"], input[autocomplete="username"]').first();
      if (await field.count()) { await field.fill(user); await sleep(1200); } else s.misses.push(`${name} username field`);
    }
    await s.shoot(name, { allowLogin: true });
    await ctx.close();
    sessions.push(s);
  };
  await page("login-sso", "localhost", LOGIN_CONFIGS.sso);
  await page("login", "localhost", LOGIN_CONFIGS.plain);
  await page("login-branded", BRANDED_HOST, LOGIN_CONFIGS.plain);
  await page("login-servers", "localhost", LOGIN_CONFIGS.servers, { user: "nora@meridianlabs.example" });
  await api.patchConfig(LOGIN_CONFIGS.plain);
  return sessions;
}

// ── Setup wizard: empty admin dirs, no JMAP_SERVER_URL, the token from the state dir
async function setup(browser, theme) {
  const token = process.env.SHOOT_SETUP_TOKEN;
  if (!token) { console.log(`[${theme}] setup skipped (SHOOT_SETUP_TOKEN unset)`); return null; }
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme);
  console.log(`[${theme}] setup wizard at ${BASE}`);
  await s.page.goto(`${BASE}/setup#token=${token}`, { waitUntil: "domcontentloaded" });
  await sleep(6000);
  // Over plain http the wizard first asks for an acknowledgement.
  if (await s.tryClick('button:has-text("Continue over HTTP")', 3000)) await sleep(2500);
  // Welcome: paste the token (the fragment is read too, but typing it is
  // reliable) and Continue verifies it.
  const tokenField = s.page.locator('input[placeholder*="hex token" i]').first();
  if (await tokenField.count()) { await tokenField.fill(token); await sleep(500); }
  if (want("setup-welcome")) await s.shoot("setup-welcome", { allowLogin: true });
  await s.mustClick('button:has-text("Continue")', "setup token step");
  await sleep(3500);
  // Server: the organisation's address, typed in. No "Test": a probe against
  // a server that doesn't exist would only show an error.
  const server = s.page.locator('input[placeholder="https://"], input[type="url"]').first();
  if (await server.count()) await server.fill(`https://${WORK_HOST}`).catch(() => {});
  else s.misses.push("setup server field");
  await sleep(1000);
  if (want("setup-server")) await s.shoot("setup-server", { allowLogin: true });
  // Sign-in, then the admin password with More settings: Next through them.
  for (const name of ["setup-auth", "setup-password"]) {
    if (!(await s.mustClick('button:has-text("Next")', name))) break;
    await sleep(3000);
    await s.page.evaluate(() => window.scrollTo(0, 0));
    if (want(name)) await s.shoot(name, { allowLogin: true });
  }
  await ctx.close();
  return s;
}

// ── Bulwark Lite: the static export in demo mode, under /webmail ──────────
async function lite(browser, theme) {
  const base = process.env.SHOOT_LITE_BASE;
  if (!base) { console.log(`[${theme}] lite skipped (SHOOT_LITE_BASE unset)`); return null; }
  const ctx = await newContext(browser, { theme });
  const s = new Session(await ctx.newPage(), theme, { base });
  console.log(`[${theme}] lite at ${base}`);
  await s.signIn();
  if (want("lite-inbox")) {
    await s.mustClick(`text=${F.invoice.row}`, "message in the Lite inbox");
    await sleep(3500);
    await s.scrollListTop();
    await s.shoot("lite-inbox");
  }
  await ctx.close();
  return s;
}

const FLOWS = { desktop, columns, phone, pwa, homelab, admin, "booking-cards": bookingCards, demologin, org, orgadmin, smallbiz, team, login, setup, lite };
const PER_RUN = new Set(["pwa"]);

(async () => {
  ensureDir(SHOTS_DIR);
  const browser = await launchBrowser();
  const sessions = [];
  const flows = Object.entries(FLOWS).filter(([name]) => !FLOW_FILTER || FLOW_FILTER.has(name));
  const unknownFlows = FLOW_FILTER ? [...FLOW_FILTER].filter((f) => !FLOWS[f]) : [];
  if (unknownFlows.length) console.log(`no flow ${unknownFlows.join(", ")} here; the flows are ${Object.keys(FLOWS).join(", ")}`);
  for (const [name, flow] of flows) {
    for (const theme of PER_RUN.has(name) ? [null] : THEMES) {
      const r = await flow(browser, theme).catch((e) => { console.log(`  ! ${name} (${theme}) failed: ${e.message}`); return { misses: [`${name} ${theme}: ${e.message}`], errors: [], written: [] }; });
      if (r) sessions.push(...(Array.isArray(r) ? r : [r]));
    }
  }
  await browser.close();
  const misses = sessions.flatMap((s) => s.misses);
  const errors = [...new Set(sessions.flatMap((s) => s.errors))];
  console.log(`\n${sessions.reduce((n, s) => n + s.written.length, 0)} captures in ${SHOTS_DIR}`);
  if (errors.length) { console.log(`page errors: ${errors.length}`); errors.slice(0, 8).forEach((e) => console.log("   !", e)); }
  if (misses.length) { console.log(`missed ${misses.length} target(s):`); misses.forEach((m) => console.log("   -", m)); process.exit(1); }
})().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
