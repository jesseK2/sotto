# Deploying Sotto

Sotto runs in two places from the same code:

| Where | Database | Server |
|---|---|---|
| **Freebuff Sites** (live) | Cloudflare D1 (`env.DB`) | Worker, Next 16.4 via OpenNext |
| Local / container host | `node:sqlite` on disk | `node server.js` |

`lib/db.ts` picks the driver at runtime: if the Worker `DB` binding exists it
uses D1, otherwise it opens `data/app.db` with `node:sqlite`. Every call in
that module is `async` for that reason.

## Live site

- Production: https://sotto-ymtx2f.freebuff.site
- Preview: https://sotto-ymtx2f-preview.freebuff.site
- Site id: `7c1a3f52-8d94-4b6e-9f21-3a5c7e0d4b88`

Both environments have their own D1 database and their own copy of each secret.

## Publishing a change

```bash
npx tsc --noEmit                 # types
npx next build --webpack         # optional: a plain build check
# then, through the Sites tools:
#   sites_prepare_next  -> freebuff-sites-build/manifest.json
#   sites_deploy        -> preview, verify, then production
#   sites_set_published -> production, published=true
```

Notes that cost time to rediscover:

- **Build with webpack, not Turbopack.** `next build` defaults to Turbopack on
  Next 16 and its output crashes the Worker at runtime
  (`ReferenceError: e is not defined`). `package.json` therefore pins
  `next build --webpack`.
- **Next is pinned to 16.4.6.** 16.5.0 makes the OpenNext bundle call
  `require(".next/server/functions-config-manifest.json")` at request time,
  which throws on Workers. 16.4.6 is inside the adapter's supported range and
  does not do this.
- **Stop `wrangler dev` before rebuilding.** It keeps handles on
  `.open-next/` and `freebuff-sites-build/assets`, so the next build fails with
  `EPERM`/`EBUSY`. Kill the wrangler process tree, not just `workerd.exe`.
- Run `next build` only when `node server.js` is stopped, and vice versa.

## Secrets

Set per environment (Sites → Secrets, or `sites_set_secret`):

| Name | Why |
|---|---|
| `DEEPGRAM_API_KEY` | Streaming/rolling transcription |
| `DEEPGRAM_MODEL` | `nova-2` by default |
| `DEEPGRAM_LANGUAGE` | `en` by default |
| `GOOGLE_API_KEY` | Answer generation |
| `GOOGLE_MODEL` | `gemini-3.5-flash-lite` (fastest that answers reliably) |
| `DEEPGRAM_TOKEN_API_KEY` | Optional, Member-role key, see below |
| `PAYSTACK_*` | Only if you take payments. `PAYSTACK_SECRET_KEY` plus the plan codes `PAYSTACK_PLAN_DAILY` (₦2,500/day), `PAYSTACK_PLAN_WEEKLY` (₦7,000/week), `PAYSTACK_PLAN_MONTHLY` (₦15,000/month). `node scripts/paystack-setup.mjs` creates the plans and writes the codes. Webhook: `https://sotto-ymtx2f.freebuff.site/api/billing/paystack`. |
| `RESEND_API_KEY` | Welcome email on signup and sign-in / password-change alerts. Resend.com -> API Keys after verifying a sending domain. Without it, no email is sent and auth still works. |
| `EMAIL_FROM` | Sender shown in those emails, e.g. `Sotto <hello@yourdomain.com>`. Must be on the domain verified in Resend. Defaults to Resend's test sender, which only delivers to the Resend account owner. |
| `APP_URL` | Public site URL used in email links. Defaults to the production site. |
| `POLAR_*` | Dollar payments for buyers outside Nigeria, through Polar (merchant of record): Starter $6/day, Professional $14.50/week, Premium $30/month. Needs `POLAR_ACCESS_TOKEN` (Polar → Settings → Access Tokens, products read/write) and `POLAR_WEBHOOK_SECRET` (Polar → Settings → Webhooks). Run `node scripts/polar-setup.mjs` to create the products and fill `POLAR_PRODUCT_DAILY`, `POLAR_PRODUCT_WEEKLY`, `POLAR_PRODUCT_MONTHLY`. Webhook: `https://sotto-ymtx2f.freebuff.site/api/billing/polar` with `order.paid`, `subscription.created`, `subscription.active`, `subscription.updated`, `subscription.canceled`, `subscription.revoked`, `subscription.uncanceled`, `subscription.cycled`, `subscription.past_due`. Add `POLAR_API_BASE=https://sandbox-api.polar.sh/v1` to use Polar sandbox. |

## Money in two currencies

- **Nigeria:** prices show in Naira (₦2,500 / ₦7,000 / ₦15,000) and go through Paystack.
- **Everywhere else:** prices show in US dollars ($6 / $14.50 / $30) and go through Polar by card. Polar is the merchant of record, so you do not need a Stripe account.
- The server picks the currency only from the visitor's country in the `cf-ipcountry` header (Cloudflare sets it: `NG` = Naira, anything else = dollars; no header = Naira). There is no switch: a visitor in Nigeria sees only Naira, and a visitor outside Nigeria sees only US dollars.

`scripts/make-secrets.mjs KEY [KEY...]` copies named keys out of `.env` into
`.secrets/` (gitignored) so `sites_set_secret` can upload them without the
value ever being printed or pasted.

### Fast streaming key (DEEPGRAM_TOKEN_API_KEY)

1. Local: paste the Member-role key after `DEEPGRAM_TOKEN_API_KEY=` in `.env`
   (project root), then restart `npm run dev`.
2. Production and preview: Sites panel for this site -> Secrets -> add
   `DEEPGRAM_TOKEN_API_KEY` to each environment, then deploy again.
3. Check locally: `node scripts/check-deepgram-token.mjs` must print
   `OK: token granted`.
4. In the call header, the badge must read `Deepgram stream`, not
   `Deepgram rolling`.

## How transcription works

1. **Deepgram stream (best).** `/api/asr/token` mints a 60-second token and the
   browser opens `wss://api.deepgram.com` itself, so no audio proxy exists in
   the app. Minting tokens requires a **Member-or-higher** Deepgram key; set it
   as `DEEPGRAM_TOKEN_API_KEY` if `DEEPGRAM_API_KEY` is a restricted one.
2. **Deepgram rolling (default here).** With only an ordinary transcription
   key, the browser cuts speech at pauses and posts each phrase to
   `/api/asr/chunk`, which asks Deepgram to transcribe it. This works in every
   browser, including iOS Safari, which has no Web Speech engine. Text lands a
   second or two behind the speaker instead of word-by-word.
3. **Browser speech (last resort).** Web Speech API when neither of the above
   can run. Chrome/Android only, microphone only.

The live header says which path is active (`Deepgram stream`, `Deepgram
rolling`, `Browser speech`).

## Phone notes

- Microphone permission is requested when you press **Start listening**; there
  is no way to transcribe without it.
- `100dvh` layout, safe-area padding and 44 px touch targets are already in
  place; the answer panel is capped at 46vh with the ask bar pinned above the
  home indicator.
- Audio is 16-bit PCM mono at 16 kHz, resampled in the browser.

## Container host (alternative)

The `Dockerfile` and `server.js` still work — mount a volume at `/data` and set
`DATABASE_FILE=/data/app.db`. Everything else is the same; there is no
WebSocket proxy to keep open.
