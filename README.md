# roommates (working name)

Mobile web prototype for finding compatible housemates in the Netherlands. People with a room swipe on people looking for one, people looking for a room swipe on rooms or on each other to search together, and a mutual like unlocks a private chat.

**Live:** https://haip-prototype.vercel.app. On a phone it's full screen; on a computer it's shown inside an iPhone frame.

**Stack:** Next.js 16 (App Router, server actions) on Vercel (Frankfurt) · Postgres on Neon (Frankfurt) via Drizzle (`neon-http`) · Cloudflare R2 for photos (Western Europe) · shadcn/ui + Tailwind 4, Geist, iOS-style components with light and dark mode.

## What's in it

- **Accounts:** e-mail + password, a phone login code (2FA) on every login (5 tries per code, rate-limited resends), an 18+ gate (date of birth plus an ID-check step), and optional student verification via a Dutch university e-mail (one address per account). Logging out signs you out on every device.
- **Simulated in this prototype, and labelled as such in the app:** SMS and e-mail delivery (codes appear as an in-app "Demo" notification until `SMS_PROVIDER_KEY` is wired up) and the iDIN/ID-scan age check.
- **Profiles:** role (has a room / needs a room), optional photo, gender, languages, status (looking / found a place / hidden), lifestyle (tidiness, sleep, guests, smoking, pets, allergies), housemate preferences and dealbreakers, plus either a listing (photos, rent, contract, features, address) or a search (budget, cities, timing). Input is validated against fixed option lists, and photos must be the user's own uploads.
- **Matching** (`src/lib/matching.ts`): symmetric hard filters, then a weighted 0–100 compatibility score with human-readable reasons. The hard filters are:
  - city
  - budget vs rent (10% tolerance); two people searching together need budgets within 50% of each other
  - number of housemates
  - gender and age preferences
  - dealbreakers
  - pets vs house rules
  - cat, dog and smoke allergies

  `exclusionReason()` says which filter hides someone, so an empty Home screen explains itself. The server re-checks everything on every swipe.
- **Swiping:** swipes are stored (you never see someone twice, across devices) and a mutual like is an instant match. The deck loads more cards as you swipe. Allergies are used for filtering but never shown on cards.
- **Chat:** private and only between matches; it polls every 3 seconds. The exact street address is revealed only after a match. Unmatching asks for confirmation.
- **Trust & safety:**
  - Report or block from any card or chat. A report or block *closes* the chat for both people but keeps the messages, so moderators can read the conversation next to the report.
  - Moderation queue at `/admin`, ordered by severity, then trusted reporters (`PRIORITISE_TRUSTED_REPORTERS`), then how many people reported the same person. A reporter's record counts distinct people, not repeat reports, and removals reversed on appeal count against them.
  - Removal states the reason, signs the person out everywhere, and bans their e-mail and phone (stored only as hashes) from signing up again. Appeals are shown on `/removed`.
  - Contact channels for users and for authorities; authority messages are listed first.
- **Privacy:** a plain-language data page (`/privacy`) matching the implementation (regions, processors, retention, rights), community rules (`/rules`), a JSON export of all your data, and instant account deletion. Deletion also removes your photos from storage; your messages stay in the other person's chat without your name, and reports about you are kept.

## Run locally

```bash
pnpm install
cp .env.example .env.local   # leave DATABASE_URL empty to use embedded Postgres (PGlite)
pnpm db:migrate && pnpm db:seed
pnpm dev
```

The seed creates 534 generated profiles across 13 cities (`SEED_COUNT` to change), plus four named demo accounts. The password for all of them is `roommates`:

| Account | Role |
|---|---|
| `sanne@demo.test` | needs a room |
| `daan@demo.test` | has a room |
| `admin@demo.test` | moderator (`/admin`) |
| `removed@demo.test` | removed account with a pending appeal |

Re-running the seed only replaces `@demo.test` accounts.

## Tests

Browser end-to-end checks (Playwright) against a running app:

```bash
pnpm exec playwright install chromium   # once
pnpm test:e2e      # 28 checks: main flows, matching + chat, report → evidence, removal, bans, session revocation, 2FA limits, contrast
pnpm test:layout   # phone + desktop sizes: the iPhone frame fits the window, card details aren't clipped
BASE=https://haip-prototype.vercel.app pnpm test:e2e   # against a deployment
```

They use the demo accounts and create throwaway `test…@example.com` accounts that delete themselves. `pnpm typecheck` and `pnpm lint` cover the code.

## Infra

- **Neon:** configured in `neon.ts`, set up with `neon deploy`. The app uses `DATABASE_URL` (pooled); migrations and seeding use `DATABASE_URL_UNPOOLED`. Migrations live in `drizzle/`; run them with `pnpm db:migrate`. Enum-like columns also have database CHECK constraints.
- **R2:** bucket `haip-prototype-media` with a public r2.dev URL. Browsers upload straight to R2 through `workers/r2-upload`, a small Worker bound to the bucket. It accepts HMAC-signed, 5-minute PUT URLs minted by `/api/upload`, and signed folder deletes when an account is deleted. S3 API keys are supported as an alternative (see `.env.example`). Deploy the Worker with `npx wrangler deploy` in `workers/r2-upload`.
- **Vercel:** one project, functions pinned to Frankfurt (`vercel.json`), with env vars set for Production and Preview. Every push to `main` deploys to production through the GitHub integration.

Seed photos are CC0 from StockSnap; see `scripts/SEED_PHOTOS.md`.
