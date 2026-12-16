# Code changes and verification

## Modified areas

| Change | Files | Verification |
| --- | --- | --- |
| Patched runtime packages | `frontend/package.json`, `frontend/package-lock.json`, `backend/requirements.txt` | Upgraded Next.js to 16.5.2 and Pillow to 13.0.0. Added pinned Argon2 library. Production npm audit and final Python audit returned zero findings. Next.js build passed with telemetry disabled. |
| Staff password onboarding and audit | `backend/app/admin.py`, `backend/app/api.py`, `backend/app/models.py`, `backend/app/security.py`, `backend/alembic/versions/d1f317fc8cd1_staff_security.py` | Temporary password restrictions, rotation, legacy scrypt upgrade and new audit events tested on PostgreSQL. |
| Payee ownership and step-up | `backend/app/admin.py`, `frontend/components/shop-owner-settings.tsx` | Wrong password, tenant ownership and authorized update regression checks. Receipt workflow still requires authorized merchant reconciliation. |
| Web controls and graceful DB unavailability | `backend/app/main.py`, `backend/app/db.py`, `backend/app/request_limits.py`, `frontend/next.config.ts`, `scripts/run-local.mjs` | Verified declared and streamed body limits, generic pool error response, missing public developer routes, cross-origin rejection and secure API caching semantics. |
| Public browse load | `backend/app/catalog_cache.py`, `backend/app/api.py`, `backend/app/main.py`, `backend/app/models.py`, migration, `frontend/components/admin.tsx` | Two-second bounded public response cache with local invalidation and collapsed misses. Recent-order lookup indexes. Vendor dashboard polling only in the Orders view. Local 200-user retest met short-run p95 targets. |
| First-login UI | `frontend/components/admin.tsx`, `frontend/components/shop-owner-settings.tsx`, `frontend/lib/api.ts` | Vendor must replace the initial password before dashboard requests run. The initial password produced during Super Admin shop setup stays exactly eight characters. |
| Tests and reproducible load scripts | `backend/tests/conftest.py`, `backend/tests/browser_server.py`, `backend/tests/test_security_controls.py`, `backend/tests/test_shop_logins.py`, `backend/tests/test_upi_checkout.py`, `backend/tests/test_request_safety.py`, `frontend/tests/admin-analytics.spec.ts`, `frontend/tests/upi-checkout.spec.ts`, `frontend/tests/shop-logins.spec.ts`, `scripts/load-test.mjs` | Test mail stays in a disposable fixture. Load runs require a loopback test marker and loopback PostgreSQL. The test session and payment fixture are absent from the backend image. |

## Compatibility and follow-up

The frontend and backend need coordinated release because payee updates now require a current password. Newly provisioned vendor accounts must change their temporary credential on first login. Existing legacy scrypt hashes upgrade on successful login. A rollback to the previous hash-only implementation would prevent logins for accounts that migrated to Argon2id or changed passwords. Retain Argon2 verification in any rollback build.

The new public menu cache expires in two seconds per process. Local administrative catalog writes invalidate it immediately. Other processes can display a cached public menu briefly. The checkout transaction always reads availability and prices from PostgreSQL. Private orders, carts, dashboards and notification streams bypass the public cache.

## Test outcomes

- PostgreSQL pytest rerun 39 passed, no failures, one HTTPX test-client deprecation warning. Earlier test setup and fixture failures were investigated before the clean rerun.
- Clean-schema migration final revision verified on PostgreSQL. Production data and revision were untouched.
- Frontend production build passed on Next.js 16.5.2. Two focused Chromium end-to-end cases passed after correcting stale test assertions. They covered the email account and sign-out flow, and Super Admin shop creation through mandatory first-login password replacement.
- Limited ASGI smoke checks passed for public docs, CORS, request lengths, pool errors, temporary-login policy, and the UPI change control.
- Sustained hosting-equivalent tests, real payment reconciliation, hosted OTP and device push delivery remain unverified.
