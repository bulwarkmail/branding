#!/usr/bin/env node
// What an admin set up on each instance before its pictures, through the
// admin API. Run once after rig.sh up: node scripts/docs/seed.mjs [instance…]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Admin, jmap, request, secrets } from "./lib.mjs";
import { FEATURES, ORG_POLICY } from "../scenarios.mjs";

const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "assets");
const dataUri = (f) => fs.readFileSync(path.join(assets, f));

async function upload(a, file, slot) {
  const form = new FormData();
  form.append("file", new Blob([dataUri(file)], { type: "image/svg+xml" }), file);
  form.append("slot", slot);
  const packed = new Request("http://x/", { method: "POST", body: form });
  const r = await request(a.instance, "POST", "/api/admin/branding", { body: Buffer.from(await packed.arrayBuffer()), headers: { cookie: a.cookie, "content-type": packed.headers.get("content-type") } });
  if (r.status >= 300) throw new Error(`branding ${slot}: ${r.status} ${r.text.slice(0, 200)}`);
}

/** Nora's inbox and her day on the throwaway Stalwart, for the pictures the demo can't give. */
async function mail() {
  const session = await jmap();
  const accountId = session.primaryAccounts["urn:ietf:params:jmap:mail"];
  const first = await jmap([["Mailbox/get", { accountId, ids: null }, "0"], ["Calendar/get", { accountId, ids: null }, "1"], ["Email/query", { accountId, limit: 1 }, "2"]], accountId);
  const inbox = first.methodResponses[0][1].list.find((m) => m.role === "inbox").id;
  const calendar = first.methodResponses[1][1].list?.[0]?.id;
  if (first.methodResponses[2][1].ids?.length) return;
  const LETTERS = [
    ["Bob Chen", "bob@example.com", "Coffee before the go/no-go?", "Hi Nora,\n\nthe place on the corner at 13:15? I want to walk through step 3 once more.\n\nBob", 1],
    ["Priya Sharma", "priya@example.com", "Budget for the Lisbon trip", "Hi Nora,\n\nthe trip is approved. Please book the hotel by Friday.\n\nPriya", 26],
    ["Ahmed Hassan", "ahmed@example.com", "Soak test passed: 48 h at 3x peak", "Done. 48 hours at three times peak traffic without an error.\n\nAhmed", 20],
    ["Alice Johnson", "alice@example.com", "Beacon launch: three things before Thursday", "Hi Nora,\n\nthe go/no-go review is on Thursday at 10:00. Before that I need three things from you:\n\n1. A written rollback plan, one page, no slides.\n2. One owner for the monitoring dashboard. I'd put Ahmed's name there.\n3. The soak test numbers, next to the budget.\n\nCan you send them by Wednesday evening?\n\nThanks,\nAlice", 0.4],
  ];
  const create = Object.fromEntries(LETTERS.map(([name, email, subject, value, hours], i) => [`m${i}`, {
    mailboxIds: { [inbox]: true }, keywords: i === 3 || i === 0 ? {} : { $seen: true }, from: [{ name, email }], to: [{ name: "Nora Lindqvist", email: "nora@example.com" }], subject,
    receivedAt: new Date(Date.now() - hours * 36e5).toISOString().replace(/\.\d+Z/, "Z"), bodyStructure: { type: "text/plain", partId: "1" }, bodyValues: { 1: { value } },
  }]));
  const at = (days, time) => `${new Date(Date.now() + days * 864e5).toISOString().slice(0, 10)}T${time}:00`;
  const event = (title, start, duration) => ({ "@type": "Event", calendarIds: { [calendar]: true }, title, start, duration, timeZone: "Europe/Berlin" });
  const r = await jmap([["Email/set", { accountId, create }, "0"], ["CalendarEvent/set", { accountId, create: { a: event("Beacon weekly", at(0, "23:00"), "PT30M"), b: event("Go/no-go review", at(1, "10:00"), "PT1H"), c: event("Lunch with Sarah", at(1, "12:30"), "PT1H") } }, "1"]], accountId);
  for (const [name, answer] of r.methodResponses) if (answer.notCreated && Object.keys(answer.notCreated).length || name === "error") console.log("  !", name, JSON.stringify(answer.notCreated ?? answer).slice(0, 300));
}

const STAFF = "meridian-staff", SUPPORT = "support-team";
const SEEDS = {
  async demo() {
    const a = await new Admin("demo").signIn();
    await a.policy({ features: FEATURES, organisation: {} });
    for (const slug of ["calendar-agenda", "translate", "ai-assistant"]) console.log(" ", slug, await a.install(slug));
    await a.policy({ forceEnabledPlugins: ["calendar-agenda", "translate", "ai-assistant"] });
  },
  async org() {
    const a = await new Admin("org").signIn();
    console.log("  send-checks", await a.install("send-checks"));
    await a.config({ appName: "Meridian Mail", loginCompanyName: "Meridian Labs", loginWebsiteUrl: "https://meridianlabs.example", loginImprintUrl: "https://meridianlabs.example/imprint", loginPrivacyPolicyUrl: "https://meridianlabs.example/privacy" });
    await upload(a, "meridian-mark.svg", "faviconUrl");
    await upload(a, "meridian-mark.svg", "appLogoLightUrl");
    await upload(a, "meridian-mark.svg", "appLogoDarkUrl");
    await upload(a, "meridian-logo-light.svg", "loginLogoLightUrl");
    await upload(a, "meridian-logo-dark.svg", "loginLogoDarkUrl");
    const { announcement, dataProtection, ...organisation } = ORG_POLICY.organisation;
    await a.policy({
      ...ORG_POLICY,
      features: { ...FEATURES, sidebarAppsEnabled: false, debugModeEnabled: false },
      forceEnabledPlugins: ["send-checks"],
      organisation: { ...organisation, devices: { ...organisation.devices, noDownloads: true, noExport: true, noOffline: false } },
      scopes: [
        { id: STAFF, label: "Meridian Labs staff", match: { domains: ["meridianlabs.example"] }, policy: { features: {}, restrictions: {}, defaults: {}, organisation: { session: { idleMinutes: 30 } } } },
        { id: SUPPORT, label: "Support team", match: { groups: ["support@meridianlabs.example"] }, policy: { features: {}, restrictions: { density: { locked: true, value: "compact" } }, defaults: {}, organisation: { session: { idleMinutes: 15 } } } },
      ],
    });
  },
  async real() {
    const a = await new Admin("real").signIn();
    // "Set up with Stalwart", as the console's dialog sends it.
    const r = await a.raw("POST", "/api/admin/oauth/setup", { origin: "https://webmail.example.com", issuerUrl: "https://mail.example.com", oauthOnly: false, fullAccess: false, stalwartUsername: "admin@example.com", stalwartSecret: secrets().stalwart });
    console.log("  oauth setup", r.status, r.text.slice(0, 400));
    await a.config({ appName: "Example Mail" });
    await a.policy({
      pushRelays: [{ label: "Example relay", url: "https://push.example.com" }],
      organisation: { session: { idleMinutes: 60 }, externalMail: { senderLabel: true, recipientWarning: false, domains: [], trustContacts: true } },
      scopes: [
        { id: "staff", label: "Staff", match: { domains: ["example.com"] }, policy: { features: {}, restrictions: {}, defaults: {}, organisation: { session: { idleMinutes: 30 } } } },
        { id: "support", label: "Support team", match: { groups: ["support@example.com"] }, policy: { features: {}, restrictions: {}, defaults: {}, organisation: { session: { idleMinutes: 15 } } } },
      ],
    });
    for (const slug of ["calendar-agenda", "translate", "ai-assistant"]) console.log(" ", slug, await a.install(slug));
    const ai = { openaiBaseUrl: "https://ai.example.com/v1", openaiKey: "docs-pictures", openaiModel: "gpt-4o-mini", allowUserKeys: true };
    for (const [key, value] of Object.entries(ai)) await a.call("PUT", "/api/admin/plugins/ai-assistant/config", { key, value });
    await a.policy({ features: { ...FEATURES, crossAllViewEnabled: false }, forceEnabledPlugins: ["calendar-agenda", "translate", "ai-assistant"] });
    await mail();
  },
};
const names = process.argv.slice(2);
const results = await Promise.allSettled(Object.entries(SEEDS).filter(([n]) => !names.length || names.includes(n)).map(async ([n, f]) => { await f(); console.log(`${n} seeded`); }));
for (const r of results) if (r.status === "rejected") { console.log("FAILED", r.reason.message); process.exitCode = 1; }
