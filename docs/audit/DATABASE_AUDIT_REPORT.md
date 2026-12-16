# The Socials PostgreSQL audit

## Live Supabase evidence

Read-only catalog queries confirmed the primary project remains at migration `7d61e3b95a24`. The schema `foodcourt` has 22 tables. Neither `anon` nor `authenticated` has schema usage or table CRUD grants there. The query found zero public-schema base tables and zero public Storage buckets. Existing private tables did not report RLS enabled. The private-schema grants prevent direct browser API roles from reading or writing application records.

Seven shops are active. Two have a nonempty merchant UPI ID. No application records or live schema settings were changed during this audit. The prior SQLite-to-Supabase migration report provides the historical exact row comparison. No new production-data copy was necessary for this audit.

The Supabase advisor reported completed security, performance and health checks. It returned seven informational unindexed foreign keys and four informational currently unused indexes. The change adds an index for staff-shop lookup and composite indexes for customer order history and vendor queue recency. Other advisor entries remain candidates for workload-driven review. The unused indexes were preserved. [Supabase database linter](https://supabase.com/docs/guides/database/database-linter)

## Runtime connection and data controls

- SQLAlchemy accepts the Psycopg PostgreSQL dialect. Production uses the Supabase transaction pooler with prepared statements disabled for that port. Alembic uses the session-mode pooler. The current connection requires TLS.
- The bounded API pool is five base plus five overflow connections per worker. Its wait and connect timeouts are five seconds. Separate deployments or push processes require their own connection budget.
- A unique user-and-checkout-key pair preserves order identity. Recorded UPI bank references are also unique. Relevant order and payment writers use PostgreSQL row locks and transactions.
- Audit revision `d1f317fc8cd1` adds a default-false staff password-change flag, a private audit event table with RLS enabled, and indexes. Existing customer, order, and shop rows are preserved. The revision was applied and verified against an isolated PostgreSQL cluster.
- The production runtime has no SQLite fallback. Test fixtures use standalone PostgreSQL and separate schemas.

## Deployment verification still required

- Rotate the exposed database credential. Provision a minimally privileged runtime login and separate the migration identity. Verify the resulting grants and TLS trust on Render. Apply access controls to any schema or bucket exposed in the future.
- Confirm network allowlisting and backup retention in the Supabase dashboard. Restore a fresh backup into an isolated database and compare row counts, foreign keys and administrator access. A live restoration drill was not performed.
- Apply the migration only during an approved release. Check audit event insertion and owner-only access under the new runtime role. Confirm schema privileges used for the RLS-protected audit table through the approved database access design.
- Review connection usage, slow queries and index plans on production-equivalent staging. No hosted connection usage or latency was inferred from local results.

Sources [Supabase production security](https://supabase.com/docs/guides/security/production-checklist), [Supabase production checklist](https://supabase.com/docs/guides/deployment/going-into-prod).
