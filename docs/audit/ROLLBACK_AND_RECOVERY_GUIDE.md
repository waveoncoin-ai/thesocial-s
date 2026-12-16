# Rollback and recovery

## Prepare the release

1. Record the running Render and Vercel revisions, schema migration revision, staff authentication mechanism and non-secret service pointers.
2. Take a Supabase backup before migration and verify its timestamp and restore availability. Keep the database-only backup in protected storage.
3. Verify a restore on isolated infrastructure. Check shop, order and account counts, foreign keys, receipts and orders awaiting payment. Check that the storefront and role-scoped admin views read the restored state.

## Roll back safely

1. If login, checkout, authorization, or migration checks fail, stop promotion. Preserve logs and note the deployment and database revisions.
2. Roll frontend and backend together so the current-password field required for UPI settings matches the API. Use a previously verified application build **with Argon2id verification support** if any accounts have upgraded. Rolling back to older scrypt-only authentication would lock those accounts out. A compatibility build must also gate users whose temporary password has not been replaced.
3. Keep the additive security-event table, indexes and password-change flag intact. The Alembic downgrade would remove audit history and is a destructive operation requiring approval and a verified backup. Validate an additive corrective migration or compatible runtime before touching live schema state.
4. Verify HTTPS health, admin access, storefront reads and a single sandboxed checkout in staging. Reconcile any live payment reference manually with the merchant before updating its order. Use the original order identity for retries.
5. If the database needs recovery, restore into a separate database first. Freeze writes for the cutover, reconcile records newer than the snapshot and obtain explicit approval before switching. Compare counts, foreign keys, payment references and open tickets after the switch.

## Security recovery

Rotate any disclosed database password in Supabase and in both pooler environment values. Verify least-privilege runtime access and keep migration credentials separately protected. Review sessions independently before rotating the app secret because it also affects existing cart, session and idempotency lookups. Retain security audit events and inspect relevant staff activity. Production restore and key-rotation operational drills remain unverified.

Sources [Supabase backups](https://supabase.com/docs/guides/platform/backups), [Render deploys and rollbacks](https://render.com/docs/deploys).
