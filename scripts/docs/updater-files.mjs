// The directory the host's update agent shares with the webmail
// (lib/updater/types.ts in the webmail): a server on OLD with VERSION
// available, one update that rolled back, and a heartbeat kept fresh by
// pictures.mjs.
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2];
const { VERSION, OLD } = process.env;
fs.mkdirSync(path.join(dir, "out", "logs"), { recursive: true });
fs.mkdirSync(path.join(dir, "in"), { recursive: true });
fs.chmodSync(path.join(dir, "in"), 0o777);
const day = 86400000;
const at = (daysAgo, h, m, s = 0) => { const d = new Date(Date.now() - daysAgo * day); d.setUTCHours(h, m, s, 0); return d.toISOString().replace(/\.\d+Z$/, "Z"); };
const id = (iso, action) => `${iso.replace(/[-:]/g, "")}-${action}`;
const failed = { startedAt: at(1, 2, 0, 4), finishedAt: at(1, 2, 3, 41) };
const ok = { startedAt: at(3, 2, 0, 6), finishedAt: at(3, 2, 6, 2) };
const prev = `${OLD.split(".").slice(0, 1)}.24.1`;
const digest = (c) => `sha256:${c.repeat(64)}`;
const run = (r, extra) => ({ id: id(r.startedAt, extra.action), reason: null, dataRestored: null, ...r, ...extra });
const last = run(ok, { action: "update", from: prev, to: OLD, result: "ok" });
const status = {
  schema: 1, agentVersion: "1.2.0", dev: false, state: "idle",
  settings: { channel: "stable", window: { start: "03:00", end: "05:00" }, timezone: "Europe/Berlin", securityImmediately: true, osUpdates: true, osReboot: false },
  settingsSeq: 1, settingsError: null, requestSeq: 0, requestError: null,
  current: { version: OLD, digest: digest("a"), since: ok.finishedAt },
  previous: { version: prev, digest: digest("b") },
  available: { version: VERSION, severity: "security", advisory: "GHSA-8wj9-vc47-pc82", releasedAt: at(0, 2, 10), autoInstallAt: null, held: false },
  nextRun: at(-1, 2, 0), rebootPending: false, last, skipped: [],
  backups: [{ id: id(ok.startedAt, "update"), at: ok.startedAt, version: prev, bytes: 48234496 }],
};
function write(f, v) { fs.writeFileSync(path.join(dir, "out", f), typeof v === "string" ? v : JSON.stringify(v)); }
// "failed" is the state after a nightly update that didn't come up.
if (process.argv[3] === "failed") {
  const undone = run(failed, { action: "update", from: OLD, to: VERSION, result: "rolled-back", reason: "not-ready" });
  Object.assign(status, { last: undone, skipped: [VERSION], available: null });
  write("history.json", [undone, last]);
  write("logs/" + undone.id + ".log", "rolled-back: not-ready\n");
} else write("history.json", [last]);
write("status.json", status);
write("logs/" + last.id + ".log", "ok\n");
write("heartbeat.json", { schema: 1, at: new Date().toISOString(), agentVersion: status.agentVersion });
