# Deploy The Socials

Use the existing Supabase project and its private `foodcourt` schema. Customers sign in with a code sent to their email address. Staff use their existing email and password. Existing orders stay associated with their original customer accounts. Orders from phone-only accounts require an independently verified account link to appear under a new email address.

## Render backend

Connect the project repository to a Render Docker web service. Set the root directory to `backend`, use its `Dockerfile`, and set the health check path to `/api/v1/health`. The image uses Render's `PORT` and applies Alembic migrations at startup. Keep `EXTERNAL_PUSH_WORKER=false` if the API should also send push messages. Choose an always-running service if orders and push delivery must work through idle periods. [Render web services](https://render.com/docs/web-services)

Set the following in the Render service's environment. Enter secrets in the hosting dashboard and keep them out of the repository.

| Name | Value |
| --- | --- |
| `DATABASE_URL` | Existing Supabase transaction pooler URL on port 6543 |
| `DIRECT_URL` | Existing Supabase session pooler URL on port 5432 |
| `DATABASE_SCHEMA` | `foodcourt` |
| `APP_SECRET` | Existing backend app secret |
| `ALLOWED_ORIGINS` | The exact Vercel or custom storefront HTTPS origin, with no path or trailing slash |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Brevo SMTP relay settings (`smtp-relay.brevo.com`, `587`, SMTP login, and SMTP key) — or set `BREVO_API_KEY` / `RESEND_API_KEY` instead |
| `OTP_FROM_EMAIL` | Verified sender address in Brevo (or Resend), such as `The Socials <orders@example.com>` |
| `PUSH_VAPID_PRIVATE_KEY` and `PUSH_VAPID_SUBJECT` | Stable push signing key and monitored contact for browser alerts |

Set up and verify your sender address or domain in Brevo under **Senders, Domains & IPs**. The API requires SMTP credentials or an API sending key plus the verified sender address at startup. It sends a six-digit code that expires after five minutes. Session and cart cookies always use the Secure attribute. [Brevo SMTP](https://developers.brevo.com/docs/send-transactional-emails-using-smtp)

## Vercel frontend

Import the same repository as a Next.js project with `frontend` as the root directory. Set `BACKEND_URL` in the Vercel Production environment to the Render HTTPS origin. Deploy the frontend again after updating this value. The frontend proxies `/api/v1` to Render, keeping session cookies on the public storefront origin. Add that origin to Render's `ALLOWED_ORIGINS`. [Vercel monorepo settings](https://vercel.com/docs/monorepos)

## Live updates

The browser opens a direct `wss://<render-origin>/api/v1/realtime/ws` connection. `BACKEND_URL` supplies the public Render origin automatically; set `NEXT_PUBLIC_REALTIME_ORIGIN` only when it differs. The exact storefront origin must be in Render's `ALLOWED_ORIGINS`. The existing `DIRECT_URL` session pooler supports the PostgreSQL notification relay between multiple API instances. One persistent listening connection is used per worker, not per browser. Local WebSocket updates continue if the database relay goes offline; reconnect and periodic HTTP refresh re-sync cached views. Never configure the transaction-mode pooler as `DIRECT_URL`. [Render WebSockets](https://render.com/docs/websocket)

Deploy the backend and frontend together. In browser DevTools → Network → WS, look for a successful upgrade to `/api/v1/realtime/ws` on Render and a `ready` message. Keep a customer menu open in one browser and edit a dish as a vendor in another; a `catalog` message should arrive and the menu/cart should change without reloading. Order messages are restricted to the customer, the owning vendor, and Super Admin. Background Web Push remains separate.

## Verify before accepting live orders

Open `/api/v1/health` through the storefront and check for `{"status":"ok"}`. Sign in with a real email and confirm the code arrives. Test staff login, the shop's UPI QR and payment reference flow, the order lifecycle and browser notifications. Each shop needs its own UPI ID to accept paid online orders. Sessions created with the previous sign-in configuration require a new sign-in.
