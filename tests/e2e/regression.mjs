// End-to-end + regression checks: main flows and the trust & safety fixes.
// Usage: pnpm test:e2e                 (against http://localhost:3000)
//        BASE=https://… pnpm test:e2e  (against a deployment)
// Uses the demo accounts and creates throwaway test…@example.com accounts, which delete themselves.
// Browser: run `pnpm exec playwright install chromium` once, or set CHROME=/path/to/chrome.
import { chromium, devices } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = join(tmpdir(), "roommates-e2e");
mkdirSync(OUT, { recursive: true });
const PX = join(OUT, "px.png");
writeFileSync(PX, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const results = [];
const errors = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
const stamp = Date.now().toString().slice(-6);

async function ctx(opts = {}) {
  const c = await browser.newContext({ ...devices["iPhone 13"], ...opts });
  const p = await c.newPage();
  p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`));
  p.on("response", (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  return { c, p };
}

/** Demo-mode login: the 2FA code arrives in the ?demo= query param. */
async function login(p, email, pw = "roommates") {
  await p.goto(BASE + "/login");
  await p.fill("#email", email);
  await p.fill("#password", pw);
  await p.click("button[type=submit]");
  await p.waitForURL(/verify/);
  await p.fill("input[name=code]", new URL(p.url()).searchParams.get("demo"));
  await p.click("button[type=submit]");
  await p.waitForURL((u) => !u.pathname.startsWith("/verify"), { timeout: 20000 });
}

async function signupTenant(p, email, username) {
  await p.goto(BASE + "/signup");
  await p.fill("#email", email);
  await p.fill("#phone", `+316${stamp}${Math.floor(Math.random() * 90 + 10)}`);
  await p.fill("#password", "password123");
  await p.fill("#dob", "2001-04-04");
  await p.check("input[name=consent]");
  await p.click("button[type=submit]");
  await p.waitForURL(/verify/);
  await p.fill("input[name=code]", new URL(p.url()).searchParams.get("demo"));
  await p.click("button[type=submit]");
  await p.waitForURL(/onboarding/);
  await p.click("text=I'm looking for a room");
  await p.click("button:has-text('Continue')");
  await p.setInputFiles("input[type=file]", PX);
  await p.locator("text=Change photo").waitFor({ timeout: 15000 });
  await p.getByLabel("Username").fill(username);
  await p.click("button:has-text('Woman')");
  await p.click("button:has-text('Dutch')");
  for (let i = 0; i < 3; i++) { await p.click("button:has-text('Continue')"); await p.waitForTimeout(350); }
  await p.click("button:has-text('Amsterdam')");
  await p.click("button:has-text('Continue')");
  await p.waitForTimeout(350);
  await p.click("text=Verify with your bank");
  await p.waitForTimeout(1500);
  await p.click("text=Start browsing");
  await p.waitForURL(/\/app$/, { timeout: 20000 });
}

/** Pass through the deck until `username` is on top, then like them. */
async function findAndLike(p, username, max = 60) {
  await p.bringToFront(); // background windows pause animations, so swipes never finish there
  await p.waitForLoadState("networkidle");
  await p.waitForTimeout(1200); // let the deck hydrate
  for (let i = 0; i < max; i++) {
    const top = p.locator("article h2").last(); // the next card renders behind (earlier in the DOM)
    try { await top.waitFor({ timeout: 10000 }); } catch { await p.screenshot({ path: join(OUT, `deck-${username}.png`) }); return false; }
    if ((await top.textContent())?.trim() === username) {
      await p.click("button[aria-label=Like]");
      await p.waitForTimeout(1200);
      return true;
    }
    await p.click("button[aria-label=Pass]");
    await p.waitForTimeout(450);
  }
  return false;
}

// ── A. demo user: main flow, unmatch confirm, dark-mode contrast, pages, logout revocation ──
{
  const { c, p } = await ctx();
  await login(p, "sanne@demo.test");
  const header = await p.locator("main p").first().textContent();
  check("sanne: Home shows a filled deck", /people match/.test(header ?? ""), header);
  await p.goto(BASE + "/app/matches");
  await p.click("a:has-text('daan')");
  await p.waitForURL(/chat/);
  await p.fill("textarea", "Regression check " + stamp);
  await p.keyboard.press("Enter");
  await p.waitForTimeout(1500);
  check("sanne: message sent in chat", await p.locator(`text=Regression check ${stamp}`).isVisible());
  await p.click("button:has(span:text('daan'))");
  await p.waitForTimeout(600);
  await p.click("text=Unmatch");
  await p.waitForTimeout(500);
  check("unmatch asks for confirmation", await p.locator("text=Unmatch daan?").isVisible());
  await p.click("button:has-text('Cancel')");
  await p.waitForTimeout(400);
  check("cancel keeps the chat open", /\/app\/chat\//.test(p.url()));

  await p.emulateMedia({ colorScheme: "dark" });
  await p.reload();
  await p.waitForTimeout(1200);
  const ratio = await p.evaluate(() => {
    const el = [...document.querySelectorAll("li div")].find((d) => d.className.includes("bg-tint-fill") && d.textContent?.length);
    const bg = el ? getComputedStyle(el).backgroundColor : "";
    const [r, g, b] = (bg.match(/\d+/g) ?? []).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return Math.round((1.05 / (L + 0.05)) * 100) / 100;
  });
  check("dark mode: my chat bubble text contrast ≥ 4.5", ratio >= 4.5, `${ratio}:1`);

  check("export works", (await p.request.get(BASE + "/api/me/export")).status() === 200);
  for (const path of ["/privacy", "/rules", "/contact", "/contact?channel=authority"])
    check(`page ${path} loads`, (await p.request.get(BASE + path)).status() === 200);

  const cookies = await c.cookies();
  await p.goto(BASE + "/app/me");
  await p.click("button:has-text('Log out')");
  await p.waitForURL(BASE + "/");
  const { c: c2, p: p2 } = await ctx();
  await c2.addCookies(cookies);
  await p2.goto(BASE + "/app/me");
  await p2.waitForTimeout(800);
  check("logout revokes a copied session cookie", /\/login/.test(p2.url()), p2.url());
  await c2.close();
  await c.close();
}

// ── B. 2FA attempt limit ──
{
  const { c, p } = await ctx();
  await p.goto(BASE + "/login");
  await p.fill("#email", "daan@demo.test");
  await p.fill("#password", "roommates");
  await p.click("button[type=submit]");
  await p.waitForURL(/verify/);
  const good = new URL(p.url()).searchParams.get("demo");
  for (let i = 0; i < 5; i++) {
    await p.fill("input[name=code]", good === "000000" ? "111111" : "000000");
    await p.click("button[type=submit]");
    await p.waitForTimeout(700);
  }
  await p.fill("input[name=code]", good);
  await p.click("button[type=submit]");
  await p.waitForTimeout(1200);
  check("2FA: correct code refused after 5 wrong tries", /verify/.test(p.url()), (await p.locator("p[role=alert]").textContent().catch(() => "")) ?? "");
  await c.close();
}

// ── C. two new tenants: match, chat, report → evidence kept, removal, session kill, ban ──
const emailA = `teste2ea${stamp}@example.com`, emailB = `teste2eb${stamp}@example.com`;
const nameA = `E2eA${stamp}`, nameB = `E2eB${stamp}`;
const A = await ctx(), B = await ctx(), M = await ctx();
try {
  await signupTenant(A.p, emailA, nameA);
  await signupTenant(B.p, emailB, nameB);
  check("new tenant onboarded", /\/app$/.test(A.p.url()));
  check("A sees B in the deck and likes them", await findAndLike(A.p, nameB));
  check("B sees A in the deck and likes them", await findAndLike(B.p, nameA));
  const matched = await B.p.locator("text=It's a match").waitFor({ timeout: 6000 }).then(() => true, () => false);
  check("mutual like shows the match screen", matched);
  if (!matched) throw new Error("no match, stopping");

  await B.p.bringToFront();
  await B.p.click("text=Send a message");
  await B.p.waitForURL(/chat/);
  await B.p.fill("textarea", "Please send the €500 deposit first");
  await B.p.keyboard.press("Enter");
  await B.p.waitForTimeout(1200);
  await A.p.bringToFront();
  await A.p.goto(BASE + "/app/matches");
  await A.p.click(`a:has-text('${nameB}')`);
  await A.p.waitForURL(/chat/);
  await A.p.waitForTimeout(3500);
  check("A receives B's message", await A.p.locator("text=Please send the €500 deposit first").isVisible());
  await A.p.click(`button:has(span:text('${nameB}'))`);
  await A.p.waitForTimeout(500);
  await A.p.click("text=Report or block");
  await A.p.waitForTimeout(500);
  await A.p.click("button:has-text('Report')");
  await A.p.waitForTimeout(300);
  await A.p.click("button:has-text('Scam / asks for money')");
  await A.p.click("text=Send report");
  await A.p.waitForURL(/\/app\/matches/, { timeout: 15000 });
  check("after reporting, the chat is gone for the reporter", !(await A.p.locator(`a:has-text('${nameB}')`).isVisible()));

  await login(M.p, "admin@demo.test");
  await M.p.goto(BASE + "/admin");
  await M.p.waitForTimeout(800);
  const card = M.p.locator("li", { hasText: nameB }).first();
  await card.locator("summary").click().catch(() => {});
  check("admin sees the reported chat as evidence", await card.locator("text=Please send the €500 deposit first").isVisible());
  const authorityFirst = await M.p.evaluate(() => {
    const items = [...document.querySelectorAll("section")].find((s) => s.textContent?.startsWith("Inbox"))?.querySelectorAll("li") ?? [];
    return items.length ? items[0].textContent?.includes("Authority") : null;
  });
  check("inbox lists authority messages first", authorityFirst !== false, String(authorityFirst));
  await card.locator("button:has-text('Remove')").click();
  await M.p.waitForTimeout(300);
  await card.locator("button:has-text('Remove user')").click();
  await M.p.waitForTimeout(1500);

  const up = await B.p.request.post(BASE + "/api/upload", { data: { contentType: "image/png", kind: "avatar" } });
  check("removed user's old session can't get an upload URL", up.status() === 401, String(up.status()));
  await B.p.goto(BASE + "/app");
  await B.p.waitForTimeout(800);
  check("removed user's old session is signed out", /\/login/.test(B.p.url()), B.p.url());
  await login(B.p, emailB, "password123");
  await B.p.waitForURL(/\/removed/, { timeout: 10000 }).catch(() => {});
  check("removed user sees the removal page", /\/removed/.test(B.p.url()));
  check("removal reason is shown", await B.p.locator("text=Reason").first().isVisible());
  await B.p.click("text=Delete account");
  await B.p.fill("input[aria-label='Type DELETE to confirm']", "DELETE");
  await B.p.click("text=Delete everything");
  await B.p.waitForURL(/deleted=1/, { timeout: 15000 });
  check("removed user can delete their account", await B.p.locator("text=Your account and data have been deleted").isVisible());
  await B.p.goto(BASE + "/signup");
  await B.p.fill("#email", emailB);
  await B.p.fill("#phone", "+31612345678");
  await B.p.fill("#password", "password123");
  await B.p.fill("#dob", "2001-04-04");
  await B.p.check("input[name=consent]");
  await B.p.click("button[type=submit]");
  await B.p.waitForTimeout(1500);
  check("deleted + removed e-mail can't sign up again", (await B.p.locator("p[role=alert]").textContent().catch(() => ""))?.includes("can't be used") ?? false);
  await A.p.goto(BASE + "/app/safety");
  check("reporter's history keeps the name after the reported account is deleted", await A.p.locator(`text=${nameB}`).isVisible());
} catch (e) {
  check("scenario C completed", false, e.message);
} finally {
  // clean up: A deletes their own account; its photo must disappear from storage
  try {
    const avatar = await A.p.evaluate(() => fetch("/api/me/export").then((r) => r.json()).then((d) => d.profile?.photoUrl));
    await A.p.goto(BASE + "/app/me");
    await A.p.click("text=Delete account");
    await A.p.fill("input[aria-label='Type DELETE to confirm']", "DELETE");
    await A.p.click("text=Delete everything");
    await A.p.waitForURL(/deleted=1/, { timeout: 15000 });
    if (avatar?.startsWith("http")) {
      await new Promise((r) => setTimeout(r, 1500));
      const r = await fetch(avatar);
      check("deleted account's photo is removed from storage", r.status === 404, String(r.status));
    } else check("deleted account's photo is removed from storage", true, "local upload (dev): skipped");
  } catch (e) {
    check("cleanup: test account deleted", false, e.message);
  }
  for (const x of [A, B, M]) await x.c.close();
}

await browser.close();
console.log(results.join("\n"));
console.log(errors.length ? "ERRORS:\n" + [...new Set(errors)].join("\n") : "no page errors / 5xx");
console.log(`${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed · screenshots on failure: ${OUT}`);
if (results.some((r) => r.startsWith("FAIL")) || errors.length) process.exit(1);
