// Layout checks across phone and desktop sizes:
// - on desktop the iPhone frame fits entirely inside the window
// - the swipe card ends in a "More about …" footer (no half-visible rows)
// - tapping it scrolls the card's details into view
// Usage: pnpm test:layout   (BASE defaults to http://localhost:3000)
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = join(tmpdir(), "roommates-layout");
mkdirSync(OUT, { recursive: true });
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const sizes = [
  ["iphone13", { ...devices["iPhone 13"] }],
  ["iphoneSE", { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
  ["desktop-1440x900", { viewport: { width: 1440, height: 900 } }],
  ["desktop-1512x860", { viewport: { width: 1512, height: 860 } }],
  ["desktop-1280x720", { viewport: { width: 1280, height: 720 } }],
];
let failed = false;

for (const [name, opts] of sizes) {
  const c = await b.newContext(opts);
  const p = await c.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "sanne@demo.test");
  await p.fill("#password", "roommates");
  await p.click("button[type=submit]");
  await p.waitForURL(/verify/);
  await p.fill("input[name=code]", new URL(p.url()).searchParams.get("demo"));
  await p.click("button[type=submit]");
  await p.waitForURL(/\/app$/);
  await p.waitForLoadState("networkidle");
  await p.waitForTimeout(1200);

  const frame = await p.evaluate(() => {
    const d = document.querySelector(".device")?.getBoundingClientRect();
    return d ? { top: Math.round(d.top), bottom: Math.round(d.bottom), vh: innerHeight, fits: d.top >= 0 && d.bottom <= innerHeight + 1 } : null;
  });
  await p.screenshot({ path: join(OUT, `${name}.png`) });
  const more = p.getByRole("button", { name: /^More about/ });
  const hadMore = await more.isVisible();
  if (hadMore) await more.click();
  await p.waitForTimeout(700);
  // the top card is the last scroll container (the next card renders behind it first)
  const scrolledBy = await p.evaluate(() => Math.round([...document.querySelectorAll("[class*=container-type]")].at(-1)?.scrollTop ?? 0));
  await p.screenshot({ path: join(OUT, `${name}-more.png`) });

  const ok = hadMore && scrolledBy > 0 && (opts.isMobile || frame?.fits === true);
  if (!ok) failed = true;
  console.log(ok ? "PASS" : "FAIL", name, JSON.stringify({ frame: opts.isMobile ? "full screen" : frame, hadMore, scrolledBy }));
  await c.close();
}

await b.close();
console.log(`screenshots: ${OUT}`);
if (failed) process.exit(1);
