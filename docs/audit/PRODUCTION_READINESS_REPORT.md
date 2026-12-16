# The Socials pre-production readiness

**Audit date:** 16 December 2026  
**Verdict:** NOT READY FOR DEPLOYMENT

The project is a Next.js storefront and PWA, a FastAPI API and push sender, and a private Supabase PostgreSQL schema. The frontend proxies API traffic on the storefront origin. Vendor Admin and Super Admin access is enforced in the API. Production deployment remains deferred pending explicit approval.

## Outcome

- Twelve grouped security findings were recorded. The groups comprise one critical, five high, and six medium findings. Eight were fixed in source, one was partially addressed, and three remain open. Dependency scanner counts are separate from these application findings.
- Public reads met the latency targets in the repeated **short** 200-user local PostgreSQL run. Storefront p95 was 338 ms, menu p95 was 325 ms, and order creation p95 was 510 ms. The 220 checkout retries returned their original order IDs.
- The pinned production dependency scans returned zero known findings after updates. Bandit reported zero findings across 2,995 inspected Python lines. These scanners have limited reachability coverage.
- No repository history was available in the The Socials workspace. The adjacent Codex Security Toolkit is a separate checkout and served as a source-review reference. Its authenticated scan service provided no evidence for this report.
- The PostgreSQL integration suite finished with 39 passing tests and one dependency deprecation warning. Clean-schema Alembic migration completed. Next.js 16.5.2 production build and TypeScript check passed. Two focused Chromium end-to-end cases passed after correcting stale test assertions. They covered the email account and sign-out flow, and Super Admin shop creation through mandatory first-login password replacement.

## Launch blockers

1. Privileged MFA enrollment and account recovery need implementation and verification. Newly provisioned vendors must already replace their temporary password before their dashboard opens. Previously provisioned eight-character credentials need an account review because password hashes do not reveal their length.
2. Rotate the database credential previously shared outside the deployment secret store and configure a dedicated application role. Keep migration credentials separate. The live private schema still has its earlier migration revision.
3. Run sustained mixed traffic against a Render/Vercel-equivalent staging environment with isolated data, realistic catalog and traffic, and hosted telemetry. The short local test cannot certify sustained capacity.
4. Confirm OTP receipt, notification delivery on Android and iOS, and the actual Render email transport. A sender is configured locally and the push signing variables are incomplete. Two of seven active shops currently have UPI IDs.
5. Verify backup restoration, deployment monitoring, browser security headers on the live HTTPS origin, and the source history secret scan before publishing.

## Evidence and files

- [Security audit and endpoint inventory](SECURITY_AUDIT_REPORT.md)
- [Performance and workload results](PERFORMANCE_LOAD_TEST_REPORT.md)
- [Supabase and migrations audit](DATABASE_AUDIT_REPORT.md)
- [Code changes and regression results](BUGS_FIXED_REPORT.md)
- [Deployment checklist](DEPLOYMENT_CHECKLIST.md)
- [Rollback and recovery](ROLLBACK_AND_RECOVERY_GUIDE.md)
- [Sanitized machine-readable results](AUDIT_TEST_RESULTS.json)

Sources used for control selection include [OWASP ASVS 5.0](https://owasp.org/projects/ASVS/), [OWASP Top 10 2025](https://top10.owasp.org/), [OWASP API Security Top 10](https://owasp.org/API-Security/editions/2023/en/0x11-t10/), and the [Supabase production checklist](https://supabase.com/docs/guides/deployment/going-into-prod).
