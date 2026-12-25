// The browser side of the docs pictures: a context per theme against one
// instance of the rig (rig.sh), small helpers to drive the app, and
// `picture()`, which crops to named elements, measures the markers from the
// same elements and writes both the file and its manifest entry.
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { loadChromium, loadSharp, ensureDir } from "../lib/paths.mjs";
import { pinnedClock, sleep } from "../lib/app.mjs";

export { sleep };
export const RIG = process.env.DOCS_RIG || path.join(process.env.HOME, "docs-rig");
export const OUT = ensureDir(process.env.DOCS_OUT || path.join(RIG, "pictures"));
export const DEBUG = ensureDir(path.join(OUT, "debug"));
export const PORTS = { demo: 8501, org: 8502, setup: 8503, real: 8504, updates: 8505 };
export const HOST = "webmail.example.com";
/** A request to the throwaway Stalwart as Nora. */
export function jmap(methodCalls, account) {
  const body = JSON.stringify({ using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail", "urn:ietf:params:jmap:calendars"], methodCalls });
  const auth = `Basic ${Buffer.from(`nora@example.com:${secrets().account}`).toString("base64")}`;
  return new Promise((resolve, reject) => {
    const req = https.request({ host: "127.0.0.1", port: 8500, servername: "mail.example.com", path: account ? "/jmap/" : "/jmap/session", method: account ? "POST" : "GET", rejectUnauthorized: false, headers: { host: "mail.example.com", authorization: auth, "content-type": "application/json" } }, (res) => {
      let t = ""; res.on("data", (d) => (t += d)).on("end", () => { try { resolve(JSON.parse(t)); } catch { reject(new Error(`JMAP ${res.statusCode}: ${t.slice(0, 200)}`)); } });
    });
    req.on("error", reject);
    req.end(account ? body : undefined);
  });
}
export const URL_ = `https://${HOST}`;
export const secrets = () => JSON.parse(fs.readFileSync(path.join(RIG, "secrets.json"), "utf8"));
const OFFICE_IP = "203.0.113.24";

/** A request to an instance as the browser's proxy would send it. */
export function request(instance, method, url, { body, headers = {} } = {}) {
  const data = body === undefined ? null : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: "127.0.0.1", port: PORTS[instance], servername: HOST, path: url, method, rejectUnauthorized: false,
      headers: { host: HOST, origin: URL_, "x-forwarded-for": OFFICE_IP, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...headers },
    }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d)).on("end", () => {
        const text = Buffer.concat(parts).toString("utf8");
        let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, text, json, cookies: res.headers["set-cookie"] ?? [] });
      });
    });
    req.on("error", reject);
    req.end(data ?? undefined);
  });
}

/** The admin API with one session per instance, kept in the rig: the login allows five tries in 15 minutes. */
export class Admin {
  constructor(instance) { this.instance = instance; this.file = path.join(OUT, `.admin-${instance}`); this.cookie = fs.existsSync(this.file) ? fs.readFileSync(this.file, "utf8") : ""; }
  async signIn() {
    if (this.cookie && (await this.raw("GET", "/api/admin/config")).status === 200) return this;
    const r = await request(this.instance, "POST", "/api/admin/auth", { body: { password: secrets().admin } });
    if (r.status !== 200) throw new Error(`admin sign-in on ${this.instance}: ${r.status} ${r.text.slice(0, 200)}`);
    this.cookie = r.cookies.map((c) => c.split(";")[0]).join("; ");
    fs.writeFileSync(this.file, this.cookie);
    return this;
  }
  raw(method, url, body) { return request(this.instance, method, url, { body, headers: { cookie: this.cookie } }); }
  async call(method, url, body) {
    const r = await this.raw(method, url, body);
    if (r.status >= 300) throw new Error(`${method} ${url}: ${r.status} ${r.text.slice(0, 300)}`);
    return r.json;
  }
  get(url) { return this.call("GET", url); }
  config(values) { return this.call("PATCH", "/api/admin/config", values); }
  async policy(values) { return this.call("PUT", "/api/admin/policy", { ...(await this.get("/api/admin/policy")), ...values }); }
  /** Install what the directory offers, saying yes to what the version reaches, as the console's dialog does. */
  async install(slug, type = "plugin") {
    const list = await this.get(`/api/admin/marketplace?q=${encodeURIComponent(slug)}&type=${type}&perPage=50`);
    const ext = (list.data ?? []).find((e) => e.slug === slug && e.type === type);
    const version = ext?.latest?.version ?? ext?.latestVersion;
    if (!version) throw new Error(`${slug} is not in the directory`);
    const body = { slug, version, type };
    let r = await this.raw("POST", "/api/admin/marketplace", body);
    if (r.status === 409 && r.json) r = await this.raw("POST", "/api/admin/marketplace", { ...body, acceptPermissions: r.json.permissionsAdded ?? [], acceptGrants: r.json.grantsAdded ?? {} });
    if (r.status >= 300) throw new Error(`install ${slug}: ${r.status} ${r.text.slice(0, 300)}`);
    return version;
  }
  browserCookies() {
    return this.cookie.split("; ").filter(Boolean).map((c) => { const i = c.indexOf("="); return { name: c.slice(0, i), value: c.slice(i + 1), url: `${URL_}/`, secure: true, httpOnly: true }; });
  }
}

export async function launch(instance) {
  return loadChromium().launch({ args: [
    "--lang=en-US", "--ignore-certificate-errors",
    `--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${PORTS[instance]},MAP mail.example.com:443 127.0.0.1:8500`,
  ] });
}

export async function open(browser, instance, theme, { width = 1040, height = 1000, mobile = false, settings = null, admin = false, clock = true, userAgent } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, colorScheme: theme, reducedMotion: "reduce",
    locale: "en-US", timezoneId: "Europe/Berlin", ignoreHTTPSErrors: true, ...(userAgent ? { userAgent } : {}),
  });
  await ctx.addInitScript(({ theme, settings }) => {
    try {
      localStorage.setItem("theme", theme);
      localStorage.setItem("theme-storage", JSON.stringify({ state: { theme }, version: 0 }));
      for (const k of ["bulwark-tour-completed", "tour-completed", "onboarding-completed", "welcome-dismissed", "pwa-install-dismissed", "pwa-prompt-dismissed"]) localStorage.setItem(k, "true");
      localStorage.setItem("bulwark-demo-simulate", "off");
      if (settings && !localStorage.getItem("settings-storage")) localStorage.setItem("settings-storage", JSON.stringify({ state: settings, version: 8 }));
    } catch { /* storage blocked */ }
  }, { theme, settings });
  if (admin) await ctx.addCookies((await new Admin(instance).signIn()).browserCookies());
  const page = await ctx.newPage();
  if (clock) await page.clock.setFixedTime(pinnedClock());
  return new Shooter(page, theme);
}

export const manifest = [];
export const misses = [];

export class Shooter {
  constructor(page, theme) { this.page = page; this.theme = theme; }
  async close() { await this.page.context().close(); }
  l(sel) { return typeof sel === "string" ? this.page.locator(sel).first() : sel; }

  async see(sel, ms = 10000) { return this.l(sel).waitFor({ state: "visible", timeout: ms }).then(() => true, () => false); }
  async miss(why) {
    misses.push(`${this.theme} ${why}`);
    console.log(`  ! ${this.theme} ${why}`);
    await this.page.screenshot({ path: path.join(DEBUG, `${this.theme}-${why.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.png`), scale: "css" }).catch(() => {});
    return false;
  }
  async tap(sel, why = String(sel), { ms = 10000, wait = 500, optional = false } = {}) {
    const ok = await this.l(sel).click({ timeout: ms }).then(() => true, () => false);
    if (!ok && !optional) return this.miss(`click ${why}`);
    await sleep(ok ? wait : 0);
    return ok;
  }
  async fill(sel, value, why = String(sel)) {
    return this.l(sel).fill(value, { timeout: 8000 }).then(() => true, () => this.miss(`fill ${why}`));
  }

  /** "Launch Demo", past the welcome box. */
  async demo() {
    await this.page.goto(`${URL_}/login`, { waitUntil: "domcontentloaded" });
    if (!(await this.tap('button:has-text("Launch Demo")', "Launch Demo", { ms: 30000 }))) return false;
    if (!(await this.see('[data-tour="email-list"], [data-tour="nav-settings"]', 30000))) return this.miss("demo mail");
    await sleep(2500);
    await this.tap('button:has-text("Got it")', "", { ms: 1500, optional: true });
    await this.tap('[data-testid="org-announcement-dismiss"]', "", { ms: 800, optional: true });
    return true;
  }
  async rail(name) { const ok = await this.tap(`[data-tour="nav-${name}"]:visible`, `rail ${name}`, { wait: 1500 }); await this.tap('button:has-text("Got it")', "", { ms: 700, optional: true }); return ok; }
  async settings(label, { advanced = false } = {}) {
    if (!this.page.url().includes("/settings")) { if (!(await this.rail("settings"))) return false; }
    const list = this.page.locator('nav[aria-label="Settings"]');
    if (!(await list.first().waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false))) return this.miss("settings list");
    if (advanced) {
      const sw = this.l('[data-testid="settings-advanced-switch"]');
      if ((await sw.getAttribute("aria-checked", { timeout: 5000 }).catch(() => null)) === "false") { await sw.click(); await sleep(500); }
    }
    return this.tap(list.getByRole("button", { name: label, exact: true }).or(list.getByRole("link", { name: label, exact: true })).first(), `settings page ${label}`, { wait: 1200 });
  }
  /** The admin console, opened on one page. */
  async admin(id) {
    if (!this.page.url().includes("/admin")) {
      await this.page.goto(`${URL_}/admin`, { waitUntil: "domcontentloaded" });
      if (!(await this.see('[data-testid="admin-page-settings"]', 40000))) return this.miss("admin console");
    }
    return this.tap(`[data-testid="admin-page-${id}"]`, `admin page ${id}`, { wait: 1800 });
  }
  section(id) { return this.page.locator(`[data-settings-section="${id}"]`).first(); }
  /** A row of a settings or admin page by its label. */
  row(label, scope = this.page.locator("main")) { return scope.getByText(label, { exact: true }).first().locator("xpath=ancestor::div[contains(@class,'py-') or contains(@class,'justify-between')][1]"); }
  async show(sel, block = "center") { await this.l(sel).evaluate((el, block) => el.scrollIntoView({ block }), block).catch(() => this.miss(`scroll to ${sel}`)); await sleep(500); }

  /**
   * One picture. `around`: the elements the crop has to hold; `pad`: free
   * space around them (number or {x, y, top, right, bottom, left});
   * `width`: the least logical width. `markers`: {at, side, dx, dy, text},
   * where side says on which side of the element the number stands.
   */
  async picture(name, { page, heading, alt, around, pad = 16, width = 520, max = 760, whole = false, markers = [], keepMouse = false }) {
    if (!keepMouse) await this.page.mouse.move(this.page.viewportSize().width - 2, 2);
    await this.page.addStyleTag({ content: '[data-tour="demo-banner"]{display:none!important} *{caret-color:transparent!important}' }).catch(() => {});
    await sleep(500);
    const view = this.page.viewportSize();
    const box = async (sel, why) => {
      const b = sel && typeof sel === "object" && "width" in sel ? sel : await this.l(sel).boundingBox({ timeout: 6000 }).catch(() => null);
      if (!b) await this.miss(`${name}: ${why}`);
      return b;
    };
    let clip = { x: 0, y: 0, ...view };
    if (!whole) {
      const boxes = [];
      for (const [i, sel] of [around].flat().entries()) { const b = await box(sel, `crop element ${i + 1}`); if (!b) return false; boxes.push(b); }
      const p = typeof pad === "number" ? { left: pad, right: pad, top: pad, bottom: pad } : { left: pad.x ?? 16, right: pad.x ?? 16, top: pad.y ?? 16, bottom: pad.y ?? 16, ...pad };
      let x0 = Math.min(...boxes.map((b) => b.x)) - p.left, x1 = Math.max(...boxes.map((b) => b.x + b.width)) + p.right;
      const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - p.top), y1 = Math.min(view.height, Math.max(...boxes.map((b) => b.y + b.height)) + p.bottom);
      if (x1 - x0 < width) { const add = (width - (x1 - x0)) / 2; x0 -= add; x1 += add; }
      if (x0 < 0) { x1 = Math.min(view.width, x1 - x0); x0 = 0; }
      if (x1 > view.width) { x0 = Math.max(0, x0 - (x1 - view.width)); x1 = view.width; }
      clip = { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
      if (clip.width > max) console.log(`  ? ${name} is ${clip.width} px wide`);
    }
    const spots = [];
    for (const [i, m] of markers.entries()) {
      let b = await box(m.at, `marker ${i + 1}`);
      if (!b) return false;
      // "after" and "before" go by the words, not by the block they are in.
      if (/^(after|before)$/.test(m.side)) {
        const own = await this.l(m.at).evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const q = r.getBoundingClientRect(), e = el.getBoundingClientRect(); return { x: q.x - e.x, y: q.y - e.y, width: q.width, height: q.height }; });
        b = { ...own, x: b.x + own.x, y: b.y + own.y }; // relative to the element, so it holds inside frames too
      }
      // Far enough that the 20 px circle also clears the element when the
      // picture is only 350 px wide.
      const gap = whole ? 26 : Math.max(15, (11 * clip.width) / 350 + 2);
      const [px, py] = { after: [b.x + b.width + gap, b.y + b.height / 2], before: [b.x - gap, b.y + b.height / 2], left: [b.x - gap, b.y + b.height / 2], right: [b.x + b.width + gap, b.y + b.height / 2], top: [b.x + b.width / 2, b.y - gap], bottom: [b.x + b.width / 2, b.y + b.height + gap], inside: [b.x + b.width - gap, b.y + b.height / 2], center: [b.x + b.width / 2, b.y + b.height / 2], start: [b.x + gap, b.y + b.height / 2] }[m.side ?? "left"];
      const x = ((px + (m.dx ?? 0) - clip.x) / clip.width) * 100, y = ((py + (m.dy ?? 0) - clip.y) / clip.height) * 100;
      if (x < 0 || x > 100 || y < 0 || y > 100) await this.miss(`${name}: marker ${i + 1} is outside the picture`);
      spots.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, text: m.text });
    }
    const png = await this.page.screenshot({ clip, type: "png" });
    const file = `${this.theme}-${name}.webp`;
    await loadSharp()(png).webp({ quality: 88, effort: 6 }).toFile(path.join(OUT, file));
    manifest.push({ name, theme: this.theme, page, heading, alt, width: clip.width * 2, height: clip.height * 2, markers: spots });
    console.log(`  + ${file} ${clip.width}x${clip.height}`);
    return true;
  }
}
