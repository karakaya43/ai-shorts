# AI SHORTS

AI SHORTS is a Turkish/English AI short-video web app. The current implementation includes Replicate video generation, scene-by-scene generation with a previous-scene frame reference, browser-side MP4 merging, and a D1-backed account API.

## Cloudflare deployment

The Worker entry point is `worker/index.js`; static assets are served through the configured `ASSETS` binding.

### Required bindings and secrets

In Cloudflare Dashboard → Workers & Pages → your AI SHORTS Worker → Settings:

1. Add a **D1 database binding** named `DB` and connect it to the AI SHORTS database.
2. Add the **Secret** `REPLICATE_API_TOKEN` with the token from your Replicate account.
3. Redeploy the Worker after changing bindings or secrets.

### Initialize the database

Create a Cloudflare D1 database, then run the SQL in `database/schema.sql` against that database (D1 → Console, or Wrangler D1 execute). The schema creates users, sessions, free/pro subscription records, credit ledger, campaign codes/redemptions, payment events, and generation job records.

The account API endpoints are:
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/auth/logout`

Passwords are hashed with PBKDF2-SHA-256 and session identifiers are stored as SHA-256 hashes. Session cookies are Secure, HttpOnly, and SameSite=Lax.

## Current implementation limits

- Video generation consumes the connected Replicate account's credits and is subject to its billing and usage limits.
- Multi-scene output can be merged in the browser using FFmpeg.wasm. Large projects may exceed available memory on mobile devices; use a modern desktop browser for longer sequences.
- The account API requires the Cloudflare D1 binding and schema migration before registration/login can work.
- Payment checkout, provider webhook verification, email verification/password recovery, credit charging/refunds, and campaign redemption UI are not yet enabled. They must be connected to a selected payment provider and configured credentials before paid memberships can be sold.
- A custom domain is not configured by this repository; the current Workers.dev address remains the deployment address until a domain is attached in Cloudflare.

Never commit API tokens, payment secrets, or database credentials to this repository.
