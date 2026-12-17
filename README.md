# Tiffin Lane food court

A mobile-first multi-vendor food court starter, built with Next.js, TypeScript, Tailwind CSS, shadcn-style UI components and a Python FastAPI backend. Food court branding and festival themes are editable by Super Admin.

See [production deployment](docs/PRODUCTION.md) for the Render API, Vercel frontend and customer email sign-in configuration.

## Project folders

- `backend/` holds the FastAPI application, database migrations, backend tests, and `backend/.env` for database, admin, and notification settings.
- `frontend/` holds the Next.js application, static assets, frontend tests, and `frontend/.env` for its API URL. Use `frontend/.env.development.local` for machine-specific development settings.
- `scripts/` and `docker-compose.yml` set up and start both services.

## Run locally

Install Node.js 24 and Python 3.12. For Docker, also install Docker Compose. Before starting the app, configure the Supabase database in `backend/.env` using the settings below. The Compose stack runs the frontend and API.

| OS | Command |
| --- | --- |
| Windows PowerShell | `./scripts/setup.ps1 -Compose` |
| Linux or macOS | `sh scripts/setup.sh --compose` |

| Interface | URL |
| --- | --- |
| Storefront | http://localhost:3000 |
| Shop Admin | http://localhost:3000/vendor-admin |
| Super Admin | http://localhost:3000/super-duper-admin |
| FastAPI API reference | http://localhost:8000/docs |

Customers sign in with codes delivered by email. Staff use their configured accounts. Set the sending credentials and HTTPS storefront origin using the [production settings](docs/PRODUCTION.md) before starting. To run Compose directly after setup, use `docker compose --env-file backend/.env up --build`.

### Without Docker

Run `./scripts/setup.ps1` on Windows or `sh scripts/setup.sh` on Linux or macOS to install dependencies locally and generate any missing environment files. Configure the database, then run `node scripts/run-local.mjs` from the project root. Add `--production` to exercise the production Next.js build and its service worker.

### Supabase configuration

Set these values in `backend/.env` for either launch method.

| Setting | Supabase connection |
| --- | --- |
| `DATABASE_URL` | **Transaction pooler** on port `6543` for FastAPI |
| `DIRECT_URL` | **Session pooler** on port `5432` for Alembic migrations |
| `DATABASE_SCHEMA` | The private application schema, `foodcourt` |

Copy the pooler host and username from the project's **Connect** dialog. Use the `postgresql+psycopg://` driver prefix, URL-encode the password, and include `sslmode=require` on both URLs. FastAPI disables Psycopg's prepared statements for the transaction pooler. Create the private schema before starting against a new project. See the [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres).

Backend tests use `TEST_DATABASE_URL` with a separate PostgreSQL test database. Use a direct connection or a session pooler with permission to create a schema. From `backend`, run `python -m pytest`. The suite creates and removes its own test schema.

For browser tests, set `TEST_DATABASE_URL` and `PLAYWRIGHT_MAIL_DIR` to a test connection and an empty private temporary directory. Run `python -m tests.browser_server` from `backend`, then start Next.js separately. Run `npm run test:e2e` from `frontend` with the same mailbox path and the fixture passwords `SHOP_ADMIN_PASSWORD=test-shop-pass` and `SUPER_ADMIN_PASSWORD=test-admin-pass`. The test server captures codes locally and uses a disposable database schema.

To start the frontend separately, run `npm.cmd run dev` from `frontend` on Windows or `npm run dev` on Linux or macOS. Set `BACKEND_URL` in `frontend/.env` to the running API, which defaults to `http://127.0.0.1:8000`. A Next.js `ECONNREFUSED` proxy error means the API is unreachable. Check its `/api/v1/health` endpoint.

For phone testing on the same Wi-Fi, set `FOODCOURT_LAN_ORIGIN` to the development computer’s reachable origin, for example `http://192.168.1.50:3000`, before running the local launcher. The launcher binds the frontend for LAN access, keeps the API behind the frontend proxy and allows requests from the configured origin. For PWA installation testing on a phone, use a trusted HTTPS development origin. Start with a phone in portrait and exercise shops, checkout, and Appearance & Themes.

## Implemented

- A multi-shop catalog with cuisine and menu filters, search and automatic shop discounts.
- Persistent shop carts with separate checkout, item options and notes, email verification and pickup.
- UPI checkout with server-calculated totals, retry-safe order creation, per-shop tickets, order tracking and collection-code verification.
- Shop-scoped admin order queue and status controls. In Shop Admin → Menu, add, edit or remove dishes, upload JPEG, PNG or WebP photos up to 5 MB, and mark dishes sold out. Super Admin can create and pause shops and edit branding.
- Theme gallery with Diwali, Navratri, Durga Puja and other presets. Supports phone preview, custom drafts, JSON import and export, publishing, time windows in Asia/Kolkata, and rollback.
- PWA manifest, icons, an offline fallback, an optimized food photo asset and PostgreSQL migrations.

## UPI checkout

In **Shop Admin → Shop → UPI payment settings**, each shop admin enters their own kitchen's merchant UPI ID from its bank or payment provider. Enter the merchant category code if provided. Each shop cart has its own checkout. When a customer places an order with UPI, the app shows that shop's QR and UPI link and keeps the other shop carts available. The server saves the amount and recipient against the order ticket. Customers can reopen unpaid orders from Orders.

The **Shop** tab also lets the shop admin edit their cover photo, kitchen name, cuisine, stand and About text, and create, edit, pause or remove their offers. Offers apply to the matching shop cart and use the best eligible percentage discount.

## Analytics

Open **Shop Admin → Analytics** for your kitchen, or **Super Admin → Analytics** to compare shops and open a kitchen's report. Period filters use India time and the date each order was placed. Orders count shop tickets. Confirmed sales and the Sold ranking use verified UPI payments. Sales use the total after discounts. The Ordered ranking also includes pending payments and historical orders that have no payment record.

On iPhone and iPad, **Pay via UPI** opens a list of compatible UPI apps. Choose an app installed on the device or scan the payment QR. [iOS web UPI links](https://www.airwallex.com/docs/payments/payment-methods/apac/upi/mobile-website-browser)

In **Shop Admin → Orders** or **Super Admin → Orders**, match the receiving UPI ID, payment note, and exact amount with a credited transaction in the bank or merchant app, then select **Confirm UPI received**. No transaction reference entry is required. The kitchen can then accept the ticket. This flow uses manual reconciliation. Automated confirmation requires a payment-provider integration. At collection, the customer shows their four-digit collection code (the last four digits of any previously issued six-digit code). [UPI merchant integration modes](https://www.npci.org.in/what-we-do/upi/faqs)

See [implementation status](docs/IMPLEMENTATION_STATUS.md) for verification and remaining work. See [reference analysis](docs/REFERENCE_ANALYSIS.md) for the observed mobile ordering flow.

## Order notifications

The bell opens the notification inbox. Vendors receive an alert for new orders placed with their shop, including orders awaiting UPI confirmation. Shop admins and super admins accept the order, mark it ready, and confirm collection with the customer's collection code. Customers receive alerts when their order is accepted, ready for pickup, and collected.

**Enable browser alerts** lets the browser show the order alert while the tab or installed web app is closed. Android uses Chrome's Web Push service. On iOS 16.4 and newer, use Share → Add to Home Screen, then open that icon and opt in. Mobile Web Push requires a trusted HTTPS origin. Localhost works for desktop development.

For an existing HTTPS developer tunnel, add its exact origin (no path or trailing slash) to the comma-separated `ALLOWED_ORIGINS` in `backend/.env` and restart with `node scripts/run-local.mjs`. Keep the server running and connected to the internet. Remove expired tunnel origins. When the address changes, open the new address and enable notifications there.

Sign in on each device, open the bell, select **Enable browser alerts**, allow permission and tap **Test in 10 seconds**. Switch to another app. The backend schedules a real encrypted notification and the service worker confirms after the browser accepts the banner request. Reopen the bell to see the result. A confirmation cannot verify audible volume or banner visibility. On Android, long-press the notification and choose Alerting and Pop on screen where available. On iPhone, enable Banners and Sounds in Settings → Notifications for the installed app.

The app remembers opt-in for the same account on that device and checks for a stale subscription on return. Signing out disconnects the session. Sign in again after session expiry (12 hours for shop admins). The browser may suspend the live stream, so the backend must be able to reach the push gateways even when no one has the site open.

By default the API runs the push sender. To separate delivery from the API, set `EXTERNAL_PUSH_WORKER=true` on the API process and run `python -m app.push_sender` in the backend directory with the same database, app secret and push keys. On Windows, `backend/Start-Phone-Alerts.cmd` uses the database configured in `backend/.env`. The sender needs outbound HTTPS access to the push services. An HTTP 2xx result means the service accepted the request. The device confirmation appears in the bell menu.

**Enable sound** plays the spoken Social alert while the app is running. Use **Play test sound** in the inbox to check playback. A tab that Chrome has suspended or closed relies on background alerts, which follow the device's notification sound and pop-up settings. Android users can download the Social sound from the inbox and select it in their phone's notification settings if the device supports importing a sound for the notification category.

Run `python -m app.web_push` from `backend` to generate `PUSH_VAPID_PRIVATE_KEY` and set `PUSH_VAPID_SUBJECT` to your monitored `mailto:` contact or HTTPS URL. Keep the signing key stable. The backend must reach `https://fcm.googleapis.com` for Chrome and `https://web.push.apple.com` for Apple. In-app notifications work before a push key is configured. Apply `alembic upgrade head` before restarting both servers.

