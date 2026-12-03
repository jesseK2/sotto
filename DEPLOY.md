# Deploying Sotto (container host)

The app runs unchanged in a container: custom Node server, WebSocket audio
proxy, SQLite on a mounted volume. No code changes needed beyond the
Dockerfile in this repo.

## 1. Push this repo to GitHub
Create a new GitHub repo and push (the `.env` file is gitignored — good,
secrets stay out).

## 2. Create a project on a container host
Pick one and connect the GitHub repo:

- **Railway** (railway.app) — "New Project → Deploy from GitHub repo"
- **Render** (render.com) — "New → Web Service → connect repo, Environment: Docker"
- **Fly.io** (fly.io) — `fly launch` (needs flyctl installed locally)

All three auto-detect the `Dockerfile`.

## 3. Add a persistent volume (important)
SQLite lives on disk. Mount a volume and point the DB at it:

| Host | Volume mount | Env var to set |
|---|---|---|
| Railway | Add a Volume, mount path `/data` | `DATABASE_FILE=/data/app.db` |
| Render | Add a Disk, mount path `/data` | `DATABASE_FILE=/data/app.db` |
| Fly.io | `fly volumes create sotto_data --size 1` then mount at `/data` in fly.toml | `DATABASE_FILE=/data/app.db` |

Without a volume, your accounts/sessions reset on every redeploy.

## 4. Set environment variables in the host's dashboard
```
NODE_ENV=production
HOST=0.0.0.0
PORT=<host provides this automatically on most platforms>
DATABASE_FILE=/data/app.db

# Optional — leave blank for demo mode (browser speech + templated answers)
DEEPGRAM_API_KEY=
DEEPGRAM_MODEL=nova-2
DEEPGRAM_LANGUAGE=en
GOOGLE_API_KEY=
GOOGLE_MODEL=gemini-3-flash-preview
# OPENAI_API_KEY=
# ANTHROPIC_API_KEY=

# Billing (only if you want Stripe)
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_PRO=
STRIPE_PRICE_MAX=

# Unlimited accounts
UNLIMITED_EMAILS=pozoude@gmail.com
```

Do NOT upload your local `.env`. Paste values into the host's env UI.

## 5. Deploy
Trigger the deploy. First build takes ~2-3 minutes. The app is ready when
the log prints `Sotto ready on http://0.0.0.0:<port>`.

## 6. Open on your phone
Use the public URL the host gives you (e.g. `https://sotto-xxxx.up.railway.app`).
Sign in with `pozoude@gmail.com` / the password you set.

## Notes
- The WebSocket audio proxy uses the same origin, so it works behind the
  host's HTTPS proxy without extra config.
- Web Speech (browser fallback) only works in Chrome; for real streaming ASR
  on a phone, set `DEEPGRAM_API_KEY` and use Chrome.
- Stripe webhooks: point the webhook at `https://<your-url>/api/billing/webhook`
  and set `STRIPE_WEBHOOK_SECRET`.
