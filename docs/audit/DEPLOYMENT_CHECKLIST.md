# The Socials deployment checklist

Deployment requires explicit approval. Current state is not ready.

## Release gates

- [x] Remove active demo paths and SQLite runtime fallback.
- [x] Confirm Supabase browser roles cannot access the private app schema.
- [x] Update flagged dependencies and rerun production scans.
- [x] Build frontend with Vercel production configuration and compilation telemetry disabled for this audit.
- [x] Apply the full Alembic chain in a disposable PostgreSQL schema.
- [x] Exercise sign-in, role gates, UPI reconciliation, collection, and idempotency against test fixtures.
- [ ] Enroll a verified MFA factor for privileged accounts and rehearse lost-factor recovery. Review older eight-character vendor credentials.
- [ ] Rotate the shared Supabase credential. Attach a least-privilege runtime login and separate session-pooler migration credential.
- [ ] Verify fresh backup and restore, audit log retention, network policy, and 503 and abuse-rate monitoring.
- [ ] Configure valid merchant UPI IDs for shops intended to take paid orders. Only two currently have IDs.
- [ ] Verify customer OTP receipt and the email provider from the actual Render service.
- [ ] Configure a stable VAPID key and contact and test Apple and Android Web Push, while active and after closing the app.
- [ ] Run 200 concurrent users for 30 minutes and sustained recovery checks on isolated hosting-equivalent staging with resource monitoring.

## Service settings

- Vercel uses the `frontend` root directory and the Render HTTPS origin in `BACKEND_URL`. The Next.js proxy keeps same-origin cookies for storefront requests. Set the exact public storefront origin in the API allowlist.
- Render runs the Dockerfile under `backend`. Use `/api/v1/health` as readiness and verify the additive migration against the staged release. Start with the tested application limit of 10 possible connections per worker and budget separately for the service worker process and migrations. Confirm the real cap and traffic before adding processes.
- Render Free instances sleep after inactivity and restrict common outbound SMTP ports. The current local settings use SMTP. For a free-service connectivity trial, use the already supported HTTPS email API after verifying the sender. Production requirements for continuous processing, reliable push and 200 concurrent users need hosted measurements. No CPU/RAM SKU or autoscaling claim follows from this local audit. [Render Free](https://render.com/docs/free) · [Render SMTP ports](https://render.com/articles/can-i-send-email-over-smtp-from-render)
- In Supabase, keep the application schema private. Require encrypted connections and check that the runtime role can access only needed application tables and functions. Maintain a protected rollback snapshot and record migration version.
