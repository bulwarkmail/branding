// The docs pictures, scene by scene. A scene signs in once on one instance
// and takes the pictures listed in `names`; scenes don't depend on each
// other, so they run side by side. `serial` scenes change server state and
// run light first, then dark.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { Admin, RIG, URL_, open, secrets, sleep } from "./lib.mjs";

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "assets");
const PAGE = {
  install: "getting-started/installation", auth: "getting-started/configuration/authentication", config: "getting-started/configuration",
  mobile: "features/mobile", pwa: "features/pwa", email: "features/email", composing: "features/email/composing", search: "features/email/search",
  calendar: "features/calendar", ai: "features/ai-assistant", admin: "guides/admin", accounts: "guides/multi-account", security: "guides/account-security",
  plugins: "guides/plugins", market: "guides/marketplace", custom: "guides/customization", roundcube: "guides/migration/roundcube",
  scopes: "guides/organisation/domains-and-groups", devices: "guides/organisation/device-policies", offline: "guides/organisation/offline-mode", checks: "guides/organisation/send-checks",
  external: "guides/organisation/external-mail", signatures: "guides/organisation/signatures", updates: "deployment/updates", slots: "extensions/plugins/slots",
};
const MAIN = "main";
const main = (s) => s.page.locator(MAIN);
const text = (s, t, exact = true) => main(s).getByText(t, { exact }).first();
/** The switch that belongs to a row, found from the row's label. */
const switchOf = (s, label) => main(s).getByText(label, { exact: true }).first().locator("xpath=following::*[@role='switch'][1]");
const inputOf = (s, label) => main(s).getByText(label, { exact: true }).first().locator("xpath=following::input[1]");
const buttonIn = (root, name) => root.getByRole("button", { name, exact: true }).first();
/** Compose a message to one person. */
async function compose(s, { to, subject, body }) {
  await s.tap('[data-tour="compose-button"]:visible', "compose", { wait: 1200 });
  const field = s.l('input[placeholder*="Recipient" i], input[name="to"]');
  await field.click({ timeout: 8000 }).catch(() => s.miss("recipient field"));
  await s.page.keyboard.type(to, { delay: 12 });
  if (!(await s.tap(`[role="option"]:has-text("${to}")`, "", { ms: 1800, optional: true }))) await s.page.keyboard.press("Enter");
  await s.fill('input[placeholder*="Subject" i], input[name="subject"]', subject, "subject");
  await s.l(".ProseMirror").click({ position: { x: 40, y: 12 } }).catch(() => s.miss("editor"));
  await s.page.keyboard.press("Control+Home");
  await s.page.keyboard.type(body, { delay: 2 });
  await sleep(500);
}
async function openMail(s, query, row) {
  await s.tap('input[placeholder*="Search mail" i]', "search field");
  await s.page.keyboard.type(query, { delay: 5 });
  await s.page.keyboard.press("Enter");
  await sleep(1200);
  // The pointer off the list first: a hovered row fades its subject out under the buttons.
  await s.page.mouse.move(s.page.viewportSize().width - 2, 2);
  await sleep(300);
  return s.tap(`[data-tour="email-list"] >> text=${row}`, row, { wait: 1800 });
}
/** Nora on the throwaway Stalwart, signed in with her password. */
async function nora(browser, theme, options = {}) {
  const s = await open(browser, "real", theme, { clock: false, ...options });
  if (options.before) await options.before(s);
  await s.page.goto(`${URL_}/login`, { waitUntil: "domcontentloaded" });
  await s.fill('input[autocomplete="username"], input[name="username"]', "nora@example.com", "email");
  await s.fill('input[type="password"]', secrets().account, "password");
  await s.tap(s.page.getByRole("button", { name: "Sign in", exact: true }).first(), "sign in", { wait: 0 });
  if (!(await s.see('[data-tour="nav-settings"], [aria-label="Settings"], [data-tour="email-list"]', 30000))) await s.miss("Nora's mail");
  await sleep(1500);
  return s;
}
/** What a browser's push service, the relay and the server's list answer once push is on. */
async function pushWorks(s) {
  await s.page.context().grantPermissions(["notifications"], { origin: URL_ });
  await s.page.addInitScript(() => {
    const bytes = new Uint8Array(65).fill(7).buffer;
    const sub = { endpoint: "https://push.example.net/1", options: {}, getKey: () => bytes, unsubscribe: async () => true, toJSON: () => ({}) };
    let on = null;
    if (!("PushManager" in window)) window.PushManager = class {};
    Object.assign(PushManager.prototype, { getSubscription: async () => on, subscribe: async () => (on = sub) });
    try { Object.defineProperty(Notification, "permission", { get: () => "granted" }); Notification.requestPermission = async () => "granted"; } catch { /* fixed */ }
  });
  const subs = [{ id: "p2", deviceClientId: "4c1e90ab7d52", expires: new Date(Date.now() + 6e8).toISOString(), types: [] }];
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  await s.page.context().route(/\/api\/push\/(vapid|register|active|verify|web|jmap)/, (route) => {
    const url = route.request().url();
    if (url.startsWith(URL_)) return route.fallback();
    const body = /vapid/.test(url) ? { publicKey: Buffer.alloc(65, 7).toString("base64url") } : { active: true, verificationCode: "1", ok: true };
    return route.fulfill({ json: body, headers: cors });
  });
  await s.page.context().route((u) => u.pathname.startsWith("/jmap"), async (route) => {
    let ask = null; try { ask = route.request().postDataJSON(); } catch { /* no JSON */ }
    if (!ask?.methodCalls?.some((c) => c[0].startsWith("PushSubscription/"))) return route.fallback();
    const methodResponses = ask.methodCalls.map(([name, args, id]) => {
      if (name === "PushSubscription/get") return [name, { list: subs, notFound: [] }, id];
      const created = {};
      for (const [k, v] of Object.entries(args.create ?? {})) { subs.unshift({ id: "p1", ...v }); created[k] = { id: "p1", expires: v.expires }; }
      return [name, { created, updated: Object.fromEntries(Object.keys(args.update ?? {}).map((k) => [k, null])), destroyed: args.destroy ?? [] }, id];
    });
    return route.fulfill({ json: { methodResponses, sessionState: "1" }, headers: cors });
  });
}

export const SCENES = [
  // ── The setup wizard, against the throwaway Stalwart ──────────────────
  { instance: "setup", serial: true, names: ["setup-token", "setup-mail-server", "setup-sign-in", "sso-redirect-uris", "setup-admin-password"], async run(browser, theme) {
    const s = await open(browser, "setup", theme, { clock: false, height: 1100, width: 1280 });
    const token = JSON.parse(execFileSync("docker", ["exec", "docs-setup", "sh", "-c", "cat $(find /app/data -name .setup-token | head -1)"], { encoding: "utf8" })).token;
    await s.page.goto(`${URL_}/setup`, { waitUntil: "domcontentloaded" });
    const field = s.page.getByPlaceholder("32-byte hex token");
    await s.see(field, 20000);
    // A made-up token in the picture, the real one to go on.
    await s.fill(field, "7f3c9a1e5b2d8046c1f7e39a6d5b04828e1f6a3c9b7d2e50f4a8163bc95d7e21", "token");
    const title = s.page.getByRole("heading").first();
    const head = s.page.getByRole("heading").nth(1);
    const go = (n) => s.page.getByRole("button", { name: n, exact: true }).first();
    const near = { x: 46, y: 24 };
    await s.picture("setup-token", { page: PAGE.install, heading: "Quickest path: Docker + setup wizard", alt: "The setup wizard's first screen with the setup token pasted into the field", around: [title, field, go("Continue")], pad: near,
      markers: [{ at: field, side: "left", dx: -3, text: "The setup token from the container's log" }, { at: go("Continue"), side: "left", dx: -5, text: "Checks the token and opens the first step" }] });
    await s.fill(field, token, "token");
    await s.tap(go("Continue"), "Continue");
    const url = s.page.getByPlaceholder("https://").first();
    await s.see(url, 15000);
    await s.fill(url, "https://mail.example.com", "server URL");
    await s.tap(go("Test"), "Test");
    const ok = s.page.getByText(/JMAP (server|endpoint|session)?.*(found|detected|answer|works|reach)/i).last();
    await sleep(2500);
    const result = url.locator("xpath=following::*[contains(@class,'success') or contains(@class,'text-success')][1]");
    if (!(await s.see(result, 8000))) { await s.miss("setup: test result"); void ok; }
    const stalwart = s.page.getByRole("switch").or(s.page.getByRole("checkbox")).last();
    await s.picture("setup-mail-server", { page: PAGE.install, heading: "Quickest path: Docker + setup wizard", alt: "The wizard's Mail server step: the address https://mail.example.com is filled in, the test has passed and the Stalwart features are on", around: [title, url, stalwart, go("Next")], pad: near,
      markers: [{ at: url, side: "left", dx: -3, text: "The address of your mail server" }, { at: result, side: "left", dx: -3, text: "Test says whether Bulwark reaches it" }, { at: stalwart, side: "left", dx: -5, text: "On when the server is Stalwart" }] });
    await s.tap(go("Next"), "Next to sign-in", { wait: 1500 });
    const sso = s.page.getByRole("switch").or(s.page.getByRole("checkbox")).first();
    await s.see(sso, 15000);
    if ((await sso.getAttribute("aria-checked").catch(() => null)) !== "true" && !(await sso.isChecked().catch(() => false))) await s.tap(sso, "OAuth switch");
    const label = (t) => s.page.getByText(t, { exact: true }).first();
    const under = (t) => label(t).locator("xpath=following::input[1]");
    await s.fill(under("OAuth client ID"), "bulwark-webmail", "client ID");
    await s.fill(under("OAuth issuer URL"), "https://login.example.com/realms/mail", "issuer");
    const uris = s.page.locator("code").filter({ hasText: "/auth/callback" }).first();
    await s.picture("setup-sign-in", { page: PAGE.install, heading: "Quickest path: Docker + setup wizard", alt: "The wizard's Sign-in step with single sign-on turned on, the client ID and issuer URL filled in and the redirect URI to register", around: [title, sso, under("OAuth client ID"), go("Next")], pad: near,
      markers: [{ at: sso, side: "left", dx: -5, text: "Turns on single sign-on. Leave it off to sign in with mail passwords only" }, { at: uris, side: "left", dx: -3, text: "Register this address at the provider" }, { at: under("OAuth client ID"), side: "left", dx: -3, text: "From your identity provider" }] });
    const list = uris.locator("xpath=ancestor::ul[1]");
    const all = s.page.getByRole("button", { name: /Show all/i }).first();
    await s.picture("sso-redirect-uris", { page: PAGE.auth, heading: "External identity providers", alt: "The list of redirect URIs with one address per language and a button to copy it", around: [list.locator("xpath=.."), list], pad: { x: 46, y: 8 },
      markers: [{ at: uris, side: "left", dx: -3, text: "The address to register at the identity provider" }, { at: all, side: "right", dx: 3, text: "Shows the addresses for the other languages" }] });
    await s.tap(sso, "OAuth switch off");
    await s.tap(go("Next"), "Next to password", { wait: 1500 });
    const pw = s.page.locator('input[type="password"]');
    await s.see(pw.first(), 15000);
    for (let i = 0; i < await pw.count(); i++) await pw.nth(i).fill("a-long-example-password");
    const more = s.page.getByText("More settings", { exact: true }).first();
    const finish = s.page.getByRole("button", { name: /Apply and finish/ }).first();
    await s.picture("setup-admin-password", { page: PAGE.install, heading: "Quickest path: Docker + setup wizard", alt: "The wizard's last step with the admin password typed twice, More settings folded and the Apply and finish button", around: [title, pw.first(), finish], pad: near,
      markers: [{ at: pw.first(), side: "left", dx: -3, text: "The password for the admin console at /admin" }, { at: more, side: "left", dx: -5, text: "Session secret, usage stats, logs and branding. The defaults are fine" }, { at: finish, side: "left", dx: -5, text: "Saves everything and opens the login page" }] });
    void head;
    await s.close();
  } },

  // ── Sign-in and the Authentication page ───────────────────────────────
  { instance: "real", names: ["login-card-sso"], async run(browser, theme) {
    const s = await open(browser, "real", theme, { clock: false, height: 900 });
    await s.page.goto(`${URL_}/login`, { waitUntil: "domcontentloaded" });
    const sso = s.page.getByRole("button", { name: /SSO|single sign-on/i }).first();
    const signIn = s.page.getByRole("button", { name: "Sign in", exact: true }).first();
    await s.see(sso, 20000);
    await s.page.locator("body").click({ position: { x: 5, y: 5 } });
    const logo = s.page.locator("main img, form img, img").first();
    await s.picture("login-card-sso", { page: PAGE.auth, heading: "OAuth 2.0 / OpenID Connect", alt: "The login page with the email and password fields and the Sign in with SSO button", around: [logo, signIn, sso], pad: { x: 90, top: 52, bottom: 52 }, width: 480,
      markers: [{ at: signIn, side: "left", dx: -26, text: "Signs in with the mail password" }, { at: sso, side: "left", dx: -26, text: "Goes to your identity provider" }] });
    await s.close();
  } },
  { instance: "real", names: ["admin-single-sign-on", "stalwart-sso-setup", "admin-groups"], async run(browser, theme) {
    const s = await open(browser, "real", theme, { admin: true, clock: false, height: 1300 });
    await s.page.route("**/api/admin/groups", (r) => r.fulfill({ json: { claim: "groups", signedIn: true, account: "nora@example.com", groups: ["staff", "mail-admins"] } }));
    if (!(await s.admin("auth"))) return s.close();
    const setup = buttonIn(main(s), "Set up with Stalwart");
    const issuer = inputOf(s, "Issuer URL");
    await s.picture("admin-single-sign-on", { page: PAGE.auth, heading: "Stalwart 1.0 as the provider", alt: "The Authentication page in the admin console with single sign-on on, the client ID bulwark-webmail and the issuer https://mail.example.com", around: [s.section("oauth").getByText("OAuth / OpenID Connect").first(), setup, issuer], pad: { x: 24, y: 14 },
      markers: [{ at: setup, side: "left", dx: -3, text: "Registers Bulwark with Stalwart and fills in the fields below" }, { at: switchOf(s, "OAuth only"), side: "left", dx: -3, text: "Hides the password form" }, { at: text(s, "Client ID"), side: "after", text: "For another provider, type its client ID and issuer URL yourself" }] });
    await s.tap(setup, "Set up with Stalwart", { wait: 1500 });
    const dlg = s.page.getByRole("dialog").first();
    await s.see("#setup-origin");
    if (await s.see("#setup-stalwart-username", 3000)) await s.fill("#setup-stalwart-username", "admin@example.com");
    if (await s.see("#setup-stalwart-secret", 500)) await s.fill("#setup-stalwart-secret", "example-password");
    await s.picture("stalwart-sso-setup", { page: PAGE.admin, heading: "OAuth auto-setup", alt: "The Set up with Stalwart dialog with the webmail address, the issuer URL and the sign-in of a Stalwart admin", around: [dlg], pad: 12, width: 0,
      markers: [{ at: "#setup-origin", side: "inside", dx: -6, text: "The address people open the webmail with" }, { at: "#setup-issuer", side: "inside", dx: -6, text: "Your Stalwart, found by itself" }, { at: "#setup-stalwart-username", side: "inside", dx: -6, text: "A Stalwart admin, used once and not stored" }] });
    await s.page.keyboard.press("Escape");
    await sleep(500);
    const sec = s.section("admin-access");
    const add = sec.getByText("Admin groups", { exact: true }).locator("xpath=following::button[1]");
    await s.show(sec, "start");
    await s.tap(add, "add group");
    const row = s.page.locator('[data-testid="admin-group-row"] input').first();
    await s.fill(row, "mail-admins", "admin group");
    await sleep(300);
    const own = s.page.locator('[data-testid="own-groups"]');
    const mode = sec.locator("select").first();
    await s.picture("admin-groups", { page: PAGE.admin, heading: "Admin groups", alt: "Admin access on the Authentication page: the group mail-admins is entered, and the line below says which groups the provider reports for nora@example.com", around: [sec.getByText("Admin groups", { exact: true }), add, row, own], pad: { x: 24, y: 18 },
      markers: [{ at: row, side: "inside", dx: -4, text: "The group's name, exactly as the provider sends it" }, { at: own, side: "after", dx: 2, text: "The groups the provider reports for your own sign-in. The name has to be in here" }] });
    void mode;
    await s.close();
  } },

  // ── What a user sees on the throwaway Stalwart ─────────────────────────
  { instance: "real", serial: true, names: ["account-password", "two-step-setup", "app-passwords", "link-phone-qr"], async run(browser, theme) {
    const s = await nora(browser, theme, { height: 1300 });
    if (!(await s.settings("Password & sign-in", { advanced: true }))) return s.close();
    const pw = main(s).locator('input[type="password"]').first();
    await s.see(pw, 15000);
    const change = buttonIn(main(s), "Change password");
    const two = main(s).getByRole("switch").first();
    await s.picture("account-password", { page: PAGE.security, heading: "Password management", alt: "Password & sign-in in Settings with the fields to change the password and the switch for two-step sign-in", around: [s.section("signin").getByText("Account security").first(), change, two, main(s).getByText(/type a code from an app/).first()], pad: { x: 24, y: 16 },
      markers: [{ at: pw, side: "inside", dx: -28, text: "Your current password, then the new one twice" }, { at: two, side: "left", dx: -3, text: "Asks for a code from your phone at sign-in" }] });
    await s.tap(two, "two-step switch", { wait: 1500 });
    const qr = s.page.getByAltText("TOTP QR code").first();
    if (await s.see(qr, 8000)) {
      const code = qr.locator("xpath=following::input[@inputmode='numeric' or @autocomplete='one-time-code'][1]");
      const box = qr.locator("xpath=ancestor::div[.//input][1]");
      await s.show(box);
      await s.picture("two-step-setup", { page: PAGE.security, heading: "Two-factor authentication (TOTP)", alt: "Turning on two-step sign-in: a QR code for the authenticator app and the fields to confirm it", around: [box], pad: { x: 24, y: 16 },
        markers: [{ at: qr, side: "left", dx: -6, text: "Scan it with your authenticator app" }, { at: code, side: "inside", dx: -6, text: "The code the app shows now" }] });
    } else await s.miss("two-step QR code");
    await s.tap(buttonIn(main(s), "Cancel"), "", { ms: 1500, optional: true });
    // App passwords and the phone link: explored below, see the page's own headings.
    const show = buttonIn(main(s), "Show QR code");
    await s.show(show);
    await s.tap(show, "Show QR code", { wait: 800 });
    const ask = show.or(text(s, "Link the mobile app")).first().locator("xpath=following::input[@type='password'][1]");
    if (await s.see(ask, 4000)) { await ask.fill(secrets().account); await s.tap(buttonIn(main(s), "Continue"), "confirm password", { wait: 3000 }); }
    const phoneQr = text(s, "Link the mobile app").locator("xpath=following::img[1]");
    if (await s.see(phoneQr, 15000)) {
      const title = text(s, "Link the mobile app");
      const copy = main(s).getByRole("button", { name: /Copy/ }).first();
      await s.show(phoneQr);
      await s.picture("link-phone-qr", { page: PAGE.mobile, heading: "Link the app from the webmail", alt: "Link the mobile app in Settings with the QR code shown and the sign-in link below it", around: [title, phoneQr.locator("xpath=ancestor::div[.//button][1]"), main(s).getByText(/No camera/).first()], pad: { x: 24, y: 18 },
        markers: [{ at: phoneQr, side: "left", dx: -6, text: "Scan it in the app with Scan a sign-in code" }, { at: copy, side: "right", dx: 3, text: "Without a camera, copy the link and paste it in the app" }] });
    } else await s.miss("phone QR code");
    const apps = main(s).getByText("App passwords", { exact: true }).last();
    await s.tap(apps.locator("xpath=following::button[normalize-space()='New app password'][1]"), "New app password", { wait: 700 });
    await s.tap(apps.locator("xpath=following::button[normalize-space()='More options'][1]"), "More options", { wait: 500 });
    const create = main(s).getByRole("button", { name: "Create", exact: true }).first();
    const app = main(s).getByPlaceholder(/Thunderbird/).first(), ips = main(s).locator("textarea").first();
    await app.fill("Thunderbird on the laptop").catch(() => s.miss("app name"));
    await ips.fill("192.0.2.0/24").catch(() => s.miss("allowed addresses"));
    await s.show(create, "center");
    await s.picture("app-passwords", { page: PAGE.security, heading: "App passwords", alt: "A new app password in Settings, named Thunderbird on the laptop and limited to the addresses 192.0.2.0/24", around: [apps, app, ips, create, apps.locator("xpath=following::p[1]")], pad: { x: 24, y: 18 },
      markers: [{ at: app, side: "inside", dx: -8, text: "A name that tells you later which app it was for" }, { at: ips, side: "inside", dx: -8, text: "Optional: works from these addresses only" }, { at: create, side: "right", dx: 90, text: "Shows the password once. Copy it into the app" }] });
    await s.close();
  } },
  { instance: "real", names: ["push-on"], async run(browser, theme) {
    const s = await nora(browser, theme, { height: 1300, before: pushWorks });
    await s.tap('button:has-text("Not now")', "", { ms: 1500, optional: true });
    if (!(await s.settings("Notifications", { advanced: true }))) return s.close();
    const sec = s.section("push");
    await s.show(sec, "start");
    const on = switchOf(s, "Turn on for this device");
    if ((await on.getAttribute("aria-checked").catch(() => "")) !== "true") await s.tap(on, "push switch", { wait: 3000 });
    if (!(await s.see(text(s, "Active on this device"), 10000))) await s.miss("push did not turn on");
    await s.show(sec, "center");
    const device = s.section("devices").getByText(/^This device/).first();
    await s.picture("push-on", { page: PAGE.mobile, heading: "In the browser", alt: "Settings, Notifications with push turned on: the switch is on, the notification service is chosen and this device is in the list", around: [sec.getByText(/^Notifications when/).first(), on, s.section("devices"), device], pad: { x: 24, y: 18 },
      markers: [{ at: text(s, "Turn on for this device"), side: "after", dx: 2, text: "On for this browser" }, { at: main(s).getByText("Notification service", { exact: true }).first().locator("xpath=following::*[self::select or @role='combobox' or @aria-haspopup='listbox'][1]"), side: "left", dx: -3, text: "The relay that passes the notifications on. Shows with advanced settings" }, { at: device, side: "after", dx: 130, text: "Every device that gets notifications. Remove one you no longer use" }] });
    await s.close();
  } },
  { instance: "real", names: ["push-iphone-browser", "push-iphone-installed"], async run(browser, theme) {
    const userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
    const phone = { width: 390, height: 844, mobile: true, userAgent };
    for (const installed of [false, true]) {
      const s = await nora(browser, theme, { ...phone, before: installed ? pushWorks : (s) => s.page.addInitScript(() => { delete window.PushManager; }) });
      await s.tap('button:has-text("Not now")', "", { ms: 1500, optional: true });
      await s.tap(s.page.getByRole("button", { name: /Settings/ }).or(s.page.getByRole("link", { name: /Settings/ })).last(), "phone settings", { wait: 1500 });
      await s.tap(s.page.getByText("Notifications", { exact: true }).last(), "phone notifications", { wait: 1500 });
      const sec = s.section("push"), on = switchOf(s, "Turn on for this device");
      await s.show(sec, "center");
      if (installed) { await s.tap(on, "push switch", { wait: 3500 }); if (!(await s.see(text(s, "Active on this device"), 8000))) await s.miss("phone push did not turn on"); }
      const hint = main(s).getByText(/On iPhone and iPad|On iOS/).first();
      await s.picture(installed ? "push-iphone-installed" : "push-iphone-browser", { page: PAGE.mobile, heading: "In the browser",
        alt: installed ? "Notifications on an iPhone with the webmail opened from the Home Screen: the switch Turn on for this device is on" : "Notifications on an iPhone in Safari: the switch can't be used, and the text says to add the website to the Home Screen first",
        around: [sec.getByText(/^Notifications when/).first(), installed ? text(s, "Active on this device") : hint, on], pad: { x: 16, y: 20 }, width: 390,
        markers: [installed ? { at: on, side: "right", dx: 3, text: "Opened from the Home Screen, the switch works" } : { at: on, side: "right", dx: 3, text: "Off in Safari until the website is on the Home Screen" }] });
      await s.close();
    }
  } },

  // ── The admin console, home server ─────────────────────────────────────
  { instance: "demo", names: ["admin-plugin-list", "marketplace-install"], async run(browser, theme) {
    const s = await open(browser, "demo", theme, { admin: true, clock: false, height: 1300 });
    if (!(await s.admin("plugins"))) return s.close();
    const title = main(s).getByRole("heading", { name: "Plugins", exact: true }).first();
    const upload = main(s).getByText("Upload plugin").first();
    const item = text(s, "Translate"), risk = main(s).getByText(/high-risk permissions/).first();
    await s.picture("admin-plugin-list", { page: PAGE.plugins, heading: "Admin console", alt: "The Plugins page in the admin console with three installed plugins, a warning about high-risk permissions and a switch for each", around: [title, upload, text(s, "Installed plugins"), text(s, "AI Assistant").locator("xpath=ancestor::*[self::li or contains(@class,'border')][1]")], pad: { x: 20, y: 18 },
      markers: [{ at: upload, side: "bottom", dy: 8, text: "Installs a plugin from a ZIP file" }, { at: risk, side: "right", dx: 4, text: "The plugin may do something sensitive. Open it to see what" }, { at: item.locator("xpath=following::*[@role='switch'][1]"), side: "top", dy: 2, text: "Turns the plugin on or off for everyone" }] });
    await s.page.setViewportSize({ width: 1280, height: 1100 });
    await s.admin("marketplace");
    await sleep(1500);
    await s.tap(main(s).getByRole("button", { name: "Plugins", exact: true }).or(main(s).getByRole("tab", { name: "Plugins", exact: true })).first(), "Plugins filter", { wait: 1200 });
    await s.l("main select").selectOption({ label: "Most downloaded" }).catch(() => s.miss("sort"));
    await sleep(2500);
    const cards = main(s).getByRole("button", { name: /Quick install|Installed/ });
    const details = main(s).getByText("Details", { exact: true });
    await s.picture("marketplace-install", { page: PAGE.market, heading: "Using the marketplace", alt: "The Marketplace page in the admin console, filtered to plugins and sorted by downloads, with the first extensions and their Quick install buttons", around: [main(s).getByRole("heading", { name: "Marketplace" }).first(), main(s).getByText("Open directory").first(), cards.nth(0), cards.nth(1), details.nth(0)], pad: { x: 16, top: 18, bottom: 26 },
      markers: [{ at: main(s).getByText("Themes", { exact: true }).first(), side: "bottom", dy: 12, text: "Show plugins or themes only" }, { at: details.nth(1), side: "bottom", dy: 6, text: "Opens the description, permissions and changelog" }, { at: main(s).getByRole("button", { name: /Quick install/ }).first(), side: "right", dx: 3, text: "Installs it" }] });
    await s.close();
  } },

  // ── Mail, on the demo ─────────────────────────────────────────────────
  { instance: "demo", names: ["filter-rules", "sieve-check", "address-details"], async run(browser, theme) {
    const s = await open(browser, "demo", theme, { admin: true, height: 1200 });
    if (!(await s.demo())) return s.close();
    if (await s.settings("Filters", { advanced: true })) {
      const add = main(s).getByText("New rule").first(), last = text(s, "Newsletters out of the inbox");
      const code = s.l('[data-testid="filter-raw-editor"]');
      await s.picture("filter-rules", { page: PAGE.email, heading: "Filters", alt: "Settings, Filters: each rule is a sentence with a switch at its end", around: [add, main(s).getByText(/Rules that sort new mail/).first(), last, switchOf(s, "Beacon mail gets its tag")], pad: { x: 24, top: 18, bottom: 34 },
        markers: [{ at: add, side: "left", dx: -3, text: "Makes a new rule" }, { at: text(s, "Receipts and invoices"), side: "after", dx: 320, text: "Click a rule to change it" }, { at: switchOf(s, "Receipts and invoices"), side: "left", dx: -3, text: "Turns the rule off without deleting it" }] });
      await s.tap(code, "Sieve editor", { wait: 1000 });
      await s.page.setViewportSize({ width: 740, height: 900 });
      const dlg = s.page.getByRole("dialog").first();
      const area = dlg.locator("textarea, .cm-content").first();
      await area.click().catch(() => s.miss("Sieve field"));
      await s.page.keyboard.press("Control+A");
      await s.page.keyboard.press("Delete");
      await s.page.keyboard.insertText('require ["fileinto"];\n# rule:[Newsletters]\nif allof (header :contains "from" "news@shop.example")\n{\n\tfileinto "Newsletters";\n}\n');
      await s.tap(dlg.getByRole("button", { name: /^(Check|Validate)/ }).first(), "Check", { wait: 1500 });
      await area.blur().catch(() => {});
      const good = dlg.getByText("The code has no mistakes").first();
      await s.picture("sieve-check", { page: PAGE.roundcube, heading: "By copying the script", alt: "The dialog Filter rules as code with a pasted Sieve script and the line The code has no mistakes", around: [dlg], pad: 12, width: 0,
        markers: [{ at: area, side: "inside", dx: -8, text: "Paste the script here" }, { at: dlg.getByRole("button", { name: /^Check/ }).first(), side: "right", dx: 3, text: "Checks it on the mail server" }, { at: good, side: "after", dx: 3, text: "Save once it says this" }] });
      await s.page.setViewportSize({ width: 1040, height: 1200 });
      await s.page.keyboard.press("Escape");
      await s.tap('[role="alertdialog"] button:text-is("Discard"), [role="dialog"] button:text-is("Discard")', "", { ms: 1500, optional: true });
      await s.tap('[role="dialog"] button:text-is("Cancel")', "", { ms: 1000, optional: true });
      // Cancel asks in the dialog's own buttons.
      await s.tap('[role="dialog"] button:text-is("Discard")', "", { ms: 1500, optional: true });
    }
    if (await s.settings("Account")) {
      const sec = s.section("addresses");
      await s.show(sec, "start");
      const who = sec.getByText("support@meridianlabs.example").first();
      await s.picture("address-details", { page: PAGE.composing, heading: "Signatures", alt: "Addresses and signatures in Settings: the list of addresses, and the chosen one's name, signature and reply-to address beside it", around: [sec.getByText("Addresses and signatures").first(), sec.getByRole("button", { name: /Add address/ }).first(), sec.getByText("Reply-to address").first()], pad: { x: 24, top: 18, bottom: 12 },
        markers: [{ at: who, side: "bottom", dy: 14, text: "Pick an address" }, { at: sec.getByText("Signature", { exact: true }).first().locator("xpath=following::select[1]"), side: "right", dx: 0, text: "Its signature. Every address has its own" }, { at: sec.getByText("Reply-to address").first().locator("xpath=following::input[1]"), side: "inside", dx: -6, text: "Where replies go, if not to the address itself" }] });
    }
    await s.close();
  } },
  { instance: "demo", names: ["search-form", "account-menu"], async run(browser, theme) {
    const s = await open(browser, "demo", theme, { admin: true, width: 1280, height: 1000 });
    if (!(await s.demo())) return s.close();
    await openMail(s, "Beacon", "Beacon add-on");
    await s.tap('button[title="More"], button[aria-label*="filter" i], button[title*="filter" i]', "search filters", { wait: 1000 });
    const field = s.l('input[placeholder*="Search mail" i]');
    const list = s.page.locator("body");
    const chip = list.getByText("Unread", { exact: true }).first(), save = list.getByRole("button", { name: "Save search" }).first(), go = list.getByRole("button", { name: "Search", exact: true }).last();
    await s.picture("search-form", { page: PAGE.search, heading: "Advanced search panel", alt: "The advanced search panel under the search bar with switches for unread, read, starred and attachments, the fields From to Search in, and the buttons Save search and Search", around: [field, chip, save, go, list.getByText("No tags", { exact: true }).first()], pad: { x: 30, top: 16, bottom: 22 }, width: 400,
      markers: [{ at: list.getByText("No tags", { exact: true }).first(), side: "after", dx: 12, text: "Narrow the results with one click" }, { at: list.getByText("Subject", { exact: true }).first(), side: "after", dx: 2, text: "Fill in only what you know" }, { at: save, side: "right", dx: 3, text: "Keeps the search in the sidebar" }] });
    await s.tap('[data-testid="account-switcher"]:visible, button:has-text("nora@meridianlabs"):visible', "account menu", { wait: 800 });
    const every = s.l('[data-testid="all-accounts"]'), more = s.l('[data-testid="add-account"]'), mine = s.l('[data-testid="account-option"]');
    await s.picture("account-menu", { page: PAGE.accounts, heading: "Switching accounts", alt: "The account menu with All accounts, two accounts with their unread counts, the star on the default account, and Add account", around: [every, more, s.page.getByText("Sign out of all accounts").first()], pad: { x: 4, y: 4 }, width: 0,
      markers: [{ at: every.getByText("All accounts").first(), side: "after", dx: 2, text: "One list for the mail of all accounts" }, { at: mine.locator("svg").last(), side: "right", dx: 2, text: "The star marks the default account" }, { at: more, side: "inside", dx: -6, text: "Signs in to another account" }] });
    await s.close();
  } },
  { instance: "demo", names: ["find-a-time"], async run(browser, theme) {
    const s = await open(browser, "demo", theme, { admin: true, width: 1280, height: 1100 });
    if (!(await s.demo())) return s.close();
    await s.rail("calendar");
    await s.tap('button[aria-label="Create event"]', "create event", { wait: 1200 });
    await s.fill('[data-tour="event-modal"] input', "Beacon launch retro", "event title");
    const att = s.l('input[placeholder*="ttendee" i], input[placeholder*="articipant" i], input[placeholder*="Name or email" i]');
    for (const who of ["Bob Chen", "Alice Johnson", "Priya Sharma"]) {
      await att.click({ timeout: 5000 }).catch(() => s.miss("attendee field"));
      await s.page.keyboard.type(who, { delay: 8 });
      if (!(await s.tap(`[role="option"]:has-text("${who}")`, "", { ms: 3000, optional: true }))) await s.page.keyboard.press("Enter");
    }
    // An hour when some are busy; a field takes what was typed when it is left.
    for (const [label, time] of [["Start time", "11:00"], ["End time", "12:00"]]) {
      const f = s.page.getByLabel(label, { exact: true }).first();
      await f.fill(time, { timeout: 5000 }).then(() => f.press("Tab"), () => s.miss(label));
    }
    await s.tap('[data-testid="find-a-time-link"]', "Find a time", { wait: 2000 });
    await s.show('[data-testid="scheduling-timeline"]');
    const line = s.l('[data-testid="scheduling-timeline"]');
    const free = s.page.getByText(/Everyone is free/).first(), busy = s.page.getByText(/ is busy /).first();
    await s.picture("find-a-time", { page: PAGE.calendar, heading: "Find a time", alt: "Availability in the event editor: a line per person with the busy times in grey, a frame around the chosen time, who is busy then, and the times when everyone is free", around: [s.page.getByText("Availability", { exact: true }).first(), line, free], pad: { x: 24, y: 16 }, width: 400,
      markers: [{ at: s.page.getByText("Bob Chen", { exact: true }).last(), side: "after", dx: 0, text: "Grey is busy. The frame is the time you picked" }, { at: busy, side: "after", dx: 2, text: "Who can't make it" }, { at: free, side: "after", dx: 2, text: "Click a time to take it" }] });
    await s.close();
  } },
  { instance: "real", serial: true, names: ["assistant-panel", "assistant-change-key"], async run(browser, theme) {
    const key = async (value) => (await new Admin("real").signIn()).call("PUT", "/api/admin/plugins/ai-assistant/config", { key: "openaiKey", value });
    await key("docs-pictures");
    const s = await nora(browser, theme, { admin: true, width: 1500, height: 720 });
    await s.tap('button:has-text("Not now")', "", { ms: 1500, optional: true });
    await s.tap('[data-tour="email-list"] >> text=Beacon launch: three things', "Alice's mail", { wait: 1500 });
    await s.tap("[data-plugin-panel-toggle]", "assistant panel", { ms: 30000, wait: 2000 });
    const panel = s.l("[data-plugin-detail-panel]");
    const frame = s.page.frameLocator('[data-plugin-detail-panel] iframe[data-plugin-frame="ai-assistant"]:not([data-plugin-frame-slot="background"])');
    const input = frame.getByRole("textbox", { name: "Message to the assistant" });
    if (!(await s.see(input, 12000))) await s.tap("[data-plugin-panel-toggle]", "assistant panel again", { wait: 1500 });
    if (!(await s.see(input, 20000))) { await s.miss("assistant input"); return s.close(); }
    const ask = async (q) => { await input.fill(q); await input.press("Enter"); await s.tap(frame.getByRole("button", { name: "Continue", exact: true }), "", { ms: 5000, optional: true }); await sleep(3000); };
    await ask("What does Alice need from me?");
    await input.blur().catch(() => {});
    let title = frame.getByText("AI assistant", { exact: true }).first();
    if (!(await title.count())) title = s.page.getByText(/^AI assistant$/i).filter({ visible: true }).first();
    await s.picture("assistant-panel", { page: PAGE.ai, heading: "Where you find it", alt: "An open message from Alice with the AI assistant's panel beside it: the question What does Alice need from me? and the answer as a list", around: [panel, s.page.getByRole("heading", { name: /Beacon launch/ }).first()], pad: { left: 20, right: 0, top: 14, bottom: 0 },
      markers: [{ at: title, side: "after", dx: 3, text: "The panel beside the message" }, { at: frame.getByText(/The go\/no-go review is/).first(), side: "bottom", dy: 12, dx: 60, text: "The answer, from the open message" }, { at: input, side: "top", dy: -42, text: "What goes along with the next question" }] });
    await key("expired");
    await ask("And by when?");
    await s.page.setViewportSize({ width: 1500, height: 940 }); // the whole dialog, without scrolling
    await sleep(800);
    await s.tap(frame.getByRole("button", { name: "Change key" }).last(), "Change key", { wait: 2500 });
    const box = s.page.getByText("Change the API key", { exact: true }).filter({ visible: true }).first().locator("xpath=ancestor::*[contains(@class,'rounded') and .//iframe][1]");
    const inBox = box.frameLocator("iframe").first();
    await inBox.locator(":focus").blur().catch(() => {});
    await s.page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await s.picture("assistant-change-key", { page: PAGE.ai, heading: "Changing the key from an error", alt: "The dialog Change the API key with the choices For everyone and Only for me", around: [box], pad: 12, width: 0,
      markers: [{ at: inBox.getByRole("button", { name: "Open admin settings" }), side: "right", dx: 3, text: "Changes the key for all users. Only admins see this" }, { at: inBox.getByRole("button", { name: "Enter key" }), side: "right", dx: 3, text: "Uses a key of your own" }] });
    await key("docs-pictures");
    await s.close();
  } },
  { instance: "real", names: ["plugin-places"], async run(browser, theme) {
    const s = await nora(browser, theme, { width: 1600, height: 900 });
    await s.tap('button:has-text("Not now")', "", { ms: 1500, optional: true });
    await compose(s, { to: "alice@example.com", subject: "Rollback plan for Thursday", body: "Hi Alice,\n\nthe rollback plan is attached. Ahmed watches the dashboard, and the soak test numbers are next to the budget now.\n\nNora" });
    const button = s.page.getByRole("button", { name: /^(AI )?Assistant$/ }).filter({ visible: true }).first();
    const panel = s.l('[data-composer-sidebar="right"]');
    if (!(await s.see(panel, 3000))) await s.tap(button, "Assistant in the composer", { ms: 20000, wait: 3000 });
    await s.see(panel, 15000);
    await sleep(2500);
    await s.page.evaluate(() => document.activeElement?.blur());
    await s.picture("plugin-places", { page: PAGE.slots, heading: "Slot catalog", alt: "The whole window while writing a message, with three places plugins draw in: a section in the mail sidebar, a button in the composer's tools row and a panel beside the composer", whole: true,
      markers: [{ at: s.page.getByText("Agenda", { exact: true }).first(), side: "after", dx: 4, text: "sidebar-section, below the folders" }, { at: button, side: "bottom", dy: 0, text: "composer-toolbar-actions, a button in the tools row" }, { at: panel, side: "center", dy: 60, text: "composer-sidebar-right, a panel beside the message" }] });
    await s.close();
  } },

  // ── Meridian Labs, an organisation ─────────────────────────────────────
  { instance: "org", names: ["feature-switches", "setting-lock", "device-switches", "device-offline", "org-signature", "org-signature-lock", "branding-logos", "send-check-rules"], async run(browser, theme) {
    const s = await open(browser, "org", theme, { admin: true, clock: false, height: 1500 });
    if (!(await s.admin("policy"))) return s.close();
    const feats = s.section("features"), locks = s.section("restrictions"), wide = { x: 24, y: 18 };
    const scopeIn = (sec) => sec.getByRole("button", { name: "Support team" }).first();
    await s.show(feats, "start");
    await s.picture("feature-switches", { page: PAGE.admin, heading: "Features and settings", alt: "Features in the admin console: Sidebar apps is switched off, the other features are on, and Applies to stands on Everyone", around: [feats.getByText("Features", { exact: true }).first(), scopeIn(feats), switchOf(s, "Sidebar apps"), switchOf(s, "Email templates"), text(s, "Email templates").locator("xpath=following::p[1]")], pad: wide,
      markers: [{ at: scopeIn(feats), side: "right", dx: 2, text: "Who the switches count for" }, { at: switchOf(s, "Sidebar apps"), side: "left", dx: -3, text: "Off: users don't see this feature" }] });
    await s.show(locks, "start");
    const lock = (n) => locks.getByText("Density", { exact: true }).first().locator(`xpath=following::input[@type='checkbox'][${n}]`);
    await s.picture("setting-lock", { page: PAGE.admin, heading: "Features and settings", alt: "Locked settings in the admin console: Density is locked to Comfortable and Interface layout to Default", around: [locks.getByText("Locked settings", { exact: true }).first(), scopeIn(locks), locks.getByText("Interface layout", { exact: true }).first(), lock(2), locks.getByText("Manage domains and groups").first()], pad: { x: 24, top: 18, bottom: 26 }, 
      markers: [{ at: scopeIn(locks), side: "right", dx: 2, text: "Everyone, or one domain or group" }, { at: lock(1), side: "left", dx: -1, text: "Lock: users get this value and can't change it" }, { at: lock(2), side: "top", dy: -3, text: "Hide: users don't see the setting at all" }] });
    await s.admin("org-devices");
    const offline = main(s).getByText("Don't let people keep mail on their devices").first();
    await s.picture("device-switches", { page: PAGE.devices, heading: "What each switch does", alt: "The Devices page in the admin console: No downloads, No export and Push without sender and subject are on for everyone, the other switches are off", around: [scopeIn(main(s)), main(s).getByText("Applies to").first(), text(s, "Manage domains and groups"), text(s, "Watermark").locator("xpath=following::p[1]"), switchOf(s, "Watermark")], pad: wide,
      markers: [{ at: scopeIn(main(s)), side: "right", dx: 2, text: "Who the switches count for" }, { at: switchOf(s, "No downloads"), side: "left", dx: -3, text: "On: attachments open in the preview only" }] });
    const block = offline.locator("xpath=ancestor::*[@data-settings-section][1]");
    await s.show(block, "center");
    await s.picture("device-offline", { page: PAGE.offline, heading: "Forbid it", alt: "Offline mode on the Devices page: people may keep mail for 30 days, up to 25 MB per file and 500 MB per account", around: [block], pad: wide,
      markers: [{ at: switchOf(s, "Don't let people keep mail on their devices"), side: "left", dx: -3, text: "On: nobody keeps mail on a device" }, { at: inputOf(s, "Keep mail for at most"), side: "left", dx: -3, text: "How far back the kept mail goes" }] });
    await s.admin("org-signatures");
    const html = main(s).locator("textarea").first(), chipName = main(s).getByText("{phone}", { exact: true }).last();
    await s.picture("org-signature", { page: PAGE.signatures, heading: "Set up a signature", alt: "The Signatures page in the admin console with an HTML signature, its plain-text version and the list of placeholders", around: [text(s, "HTML signature"), html, main(s).getByText("mobile number the user fills in").first(), chipName], pad: wide,
      markers: [{ at: html, side: "inside", dx: -12, dy: 8, text: "The signature, with placeholders for each user's details" }, { at: text(s, "Placeholders"), side: "after", dx: 275, text: "Click one to insert it at the cursor" }] });
    const preview = text(s, "Preview"), row = main(s).getByText(/Lock: users can't change signatures/).first();
    await s.show(row, "center");
    await s.picture("org-signature-lock", { page: PAGE.signatures, heading: "Lock or hide it", alt: "The preview of the organisation signature for Alex Example, and the Signatures row with Lock ticked", around: [preview, row, main(s).getByText("For a user who filled in no details").first(), main(s).getByText("Hide", { exact: true }).last()], pad: wide,
      markers: [{ at: preview, side: "after", dx: 2, text: "What a user's signature looks like" }, { at: html.locator("xpath=following::input[@type='checkbox'][2]"), side: "left", dx: -2, text: "Lock: replaces every user's own signature" }] });
    await s.admin("branding");
    const images = s.section("images"), fav = images.getByText("Favicon", { exact: true }).first();
    await s.show(images, "start");
    await s.picture("branding-logos", { page: PAGE.custom, heading: "Customization", alt: "Images and logos on the Branding page: favicon, app logo and login logo are uploaded, each with a small preview", around: [images], pad: wide,
      markers: [{ at: fav.locator("xpath=following::input[not(@type='file')][1]"), side: "bottom", dy: -2, text: "The address of a picture, if you don't upload one" }, { at: fav.locator("xpath=following::input[not(@type='file')][1]/following::button[1]"), side: "top", dy: 2, text: "Uploads a file, up to 2 MB" }, { at: images.locator("img").first(), side: "left", dx: -38, text: "The logo as users see it" }] });
    await s.admin("plugins");
    await s.tap(text(s, "Send Checks"), "Send Checks page", { wait: 1500 });
    const iban = main(s).getByRole("heading", { name: "IBANs", exact: true }).first(), outside = switchOf(s, "Payment card numbers");
    await s.show(iban, "center");
    await s.picture("send-check-rules", { page: PAGE.checks, heading: "Rules", alt: "The rules for IBANs and payment card numbers on the plugin's page: both warn, and only when a recipient is outside the organisation", around: [iban, iban.locator("xpath=following::*[@role='combobox' or self::select or @aria-haspopup='listbox'][1]"), outside, main(s).getByText("Only outside the organisation").nth(1)], pad: { x: 24, top: 16, bottom: 24 },
      markers: [{ at: iban.locator("xpath=following::*[@role='combobox' or self::select or @aria-haspopup='listbox'][1]"), side: "left", dx: -3, text: "Warn asks the user, Block stops the message" }, { at: switchOf(s, "IBANs"), side: "left", dx: -3, text: "Off: checks mail inside the organisation too" }] });
    await s.close();
  } },
  { instance: "real", names: ["domains-groups", "effective-policy", "admin-server-sources"], async run(browser, theme) {
    const s = await open(browser, "real", theme, { admin: true, clock: false, height: 1400 });
    if (!(await s.admin("settings"))) return s.close();
    const badge = (v) => main(s).getByText(v, { exact: true }).first();
    const name = inputOf(s, "Application name"), jmap = inputOf(s, "JMAP server URL");
    const undo = badge("admin").locator("xpath=following::button[1]");
    await s.picture("admin-server-sources", { page: PAGE.config, heading: "Configuration model", alt: "Two rows of the Server page in the admin console: the application name is marked admin, the JMAP server URL is marked env", around: [text(s, "Application name"), name, jmap, undo], pad: { x: 24, y: 26 },
      markers: [{ at: badge("admin"), side: "left", dx: -3, text: "Saved here. It wins over the environment" }, { at: badge("env"), side: "left", dx: -3, text: "Comes from an environment variable" }] });
    await s.admin("organisation");
    const scopes = s.section("scopes"), eff = s.section("effective");
    await s.see(eff.locator("input").first(), 20000);
    await s.picture("domains-groups", { page: PAGE.scopes, heading: "Domains and groups", alt: "Domains and groups in the admin console with the entry Staff for the domain example.com and the entry Support team for the group support@example.com", around: [scopes], pad: { x: 24, y: 18 },
      markers: [{ at: scopes.getByRole("button", { name: /Add groups/ }), side: "right", dx: 2, text: "Adds an entry for a domain or a group" }, { at: scopes.locator("input").nth(1), side: "inside", dx: -8, text: "Matches everyone with an address in this domain" }, { at: scopes.locator("input").nth(5), side: "inside", dx: -8, text: "Matches the members of this group" }] });
    await eff.locator("input").nth(0).fill("nora@example.com");
    await eff.locator("input").nth(1).fill("support@example.com");
    await s.page.locator("main h3").first().click();
    await sleep(1200);
    await s.show(eff, "center");
    await s.picture("effective-policy", { page: PAGE.scopes, heading: "What a user gets", alt: "Effective policy for nora@example.com as a member of support@example.com: each setting with its value and the entry that set it", around: [eff], pad: { x: 24, y: 18 },
      markers: [{ at: eff.locator("input").nth(0), side: "inside", dx: -8, text: "The user, and the groups they are in" }, { at: eff.getByText(/Applies, in this order/), side: "after", dx: 2, text: "Later entries win" }, { at: eff.getByText("Support team", { exact: true }).first(), side: "after", dx: 2, text: "The entry this value comes from" }] });
    await s.close();
  } },
  { instance: "org", names: ["external-badge", "external-confirm", "send-check-warning", "composer-signature"], async run(browser, theme) {
    const s = await open(browser, "org", theme, { admin: true, width: 1280, height: 1000 });
    if (!(await s.demo())) return s.close();
    await openMail(s, "Invoice 2026-089", "Invoice 2026-089");
    const ext = s.page.getByText("External", { exact: true }).filter({ visible: true }).last();
    const subject = s.page.getByRole("heading", { name: /Invoice 2026-089/ }).first();
    await s.picture("external-badge", { page: PAGE.external, heading: "What users see", alt: "The top of an open message from Sarah Kim with the chip External next to the sender's name", around: [subject, ext, s.page.getByText("Show details").first(), s.page.locator('button[aria-label*="Forward" i]:visible').last()], pad: { x: 20, y: 16 },
      markers: [{ at: ext, side: "bottom", dy: 2, text: "The sender is outside your organisation. Hover or tap it to see the domain" }] });
    await compose(s, { to: "accounts@designco.example", subject: "Refund for Lumen Logistics", body: "Hi,\n\nplease refund the double payment to this account:\nDE89 3704 0044 0532 0130 00\n\nThanks,\nNora" });
    await s.tap(s.page.getByRole("button", { name: "Send", exact: true }).first(), "send", { wait: 1500 });
    const dlg = s.page.locator('[role="alertdialog"]:visible, [role="dialog"]:visible').last();
    await s.picture("external-confirm", { page: PAGE.external, heading: "What users see", alt: "The dialog Send outside your organisation? with the recipient accounts@designco.example and the buttons Back and Send anyway", around: [dlg], pad: 12, width: 0,
      markers: [{ at: dlg.getByText("accounts@designco.example").first(), side: "after", dx: 3, text: "Every recipient outside the organisation" }, { at: dlg.getByRole("button", { name: "Back" }).first(), side: "left", dx: -3, text: "Returns to the message, nothing is sent" }] });
    await s.tap(dlg.getByRole("button", { name: "Send anyway" }).first(), "send anyway", { wait: 1800 });
    const head = s.page.getByText("Check before sending").filter({ visible: true }).first();
    await s.see(head);
    const check = head.locator("xpath=ancestor::*[contains(@class,'rounded') and .//button][1]");
    await s.picture("send-check-warning", { page: PAGE.checks, heading: "Rules", alt: "The dialog Check before sending, which found an IBAN in a message to accounts@designco.example", around: [check], pad: 12, width: 0,
      markers: [{ at: check.getByText(/^IBAN/).first(), side: "after", dx: 3, text: "What the check found" }, { at: check.getByRole("button", { name: "Go back" }).first(), side: "left", dx: -3, text: "Returns to the message, nothing is sent" }] });
    await s.tap(check.getByRole("button", { name: "Go back" }).first(), "go back");
    const own = s.page.locator(".ProseMirror").first(), foot = s.page.getByText("Added when you send").first();
    await s.picture("composer-signature", { page: PAGE.signatures, heading: "What users fill in", alt: "A message being written: Nora's name, job title, company and phone number stand in the organisation signature, and the disclaimer below it is marked Added when you send", around: [own, foot, s.page.getByText(/may contain confidential/).first()], pad: { left: -7, right: 0, top: -4, bottom: 16 },
      markers: [{ at: own.getByText("Meridian Labs").first(), side: "after", dx: 90, text: "The organisation signature with Nora's details" }, { at: foot, side: "after", dx: 3, dy: -12, text: "The disclaimer, below every message" }] });
    await s.close();
  } },

  // ── Updates ────────────────────────────────────────────────────────────
  { instance: "updates", serial: true, names: ["updates-available", "update-rolled-back"], async run(browser, theme) {
    const files = (state) => execFileSync(process.execPath, [path.join(path.dirname(ASSETS), "docs", "updater-files.mjs"), path.join(RIG, "updater"), state], { env: { ...process.env, VERSION: process.env.DOCS_VERSION || "1.26.0", OLD: process.env.DOCS_OLD_VERSION || "1.25.2" } });
    files("available");
    const s = await open(browser, "updates", theme, { admin: true, clock: false, height: 1400 });
    if (!(await s.admin("version"))) return s.close();
    const now = main(s).getByText("Update now", { exact: true }).first(), back = main(s).getByText("Roll back", { exact: true }).first();
    await s.see(now, 15000);
    const title = main(s).getByRole("heading", { name: "Updates" }).first();
    const from = inputOf(s, "Maintenance window");
    await s.picture("updates-available", { page: PAGE.updates, heading: "In the admin console", alt: "The Updates page: 1.25.2 is running, 1.26.0 is available, and below are the maintenance buttons and the settings for automatic updates", around: [title, main(s).getByText("Check now").first(), from, text(s, "Time zone")], pad: { x: 20, top: 18, bottom: 22 },
      markers: [{ at: now, side: "left", dx: -10, text: "Installs the new version now" }, { at: back, side: "left", dx: -12, text: "Goes back to the version before" }, { at: from, side: "left", dx: -3, text: "When updates install by themselves" }] });
    files("failed");
    await s.page.reload();
    await s.see(text(s, "Last run"), 20000);
    await sleep(2500);
    const run = main(s).getByText("Rolled back", { exact: true }).first(), log = main(s).getByText("Show log", { exact: true }).first();
    await s.picture("update-rolled-back", { page: PAGE.updates, heading: "When it goes wrong", alt: "The Updates page after a failed update: 1.25.2 is still running, and the last run from 1.25.2 to 1.26.0 is marked Rolled back with the reason below", around: [text(s, "Running"), text(s, "Next run").locator("xpath=following::*[contains(text(),'AM') or contains(text(),'PM')][1]"), run, log], pad: { x: 20, y: 20 },
      markers: [{ at: run.locator("xpath=following::*[contains(text(),'ago')][1]"), side: "after", dx: 2, dy: -12, text: "The new version was undone, the old one keeps running" }, { at: log, side: "after", dx: 2, dy: 6, text: "Shows what happened, step by step" }] });
    files("available");
    await s.close();
  } },
];
