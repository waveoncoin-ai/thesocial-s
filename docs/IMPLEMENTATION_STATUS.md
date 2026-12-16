# First working build

| Area | Status |
| --- | --- |
| Customer storefront | Mobile layouts with real catalog, search, offers and persistent cart data |
| Checkout | Email verification and shop-specific UPI payments |
| Admin | Shop-isolated queue, pickup validation, dish editing with photo uploads, sold-out controls and dish removal |
| Appearance | Editable presets, phone preview, drafts, instant publishing, scheduled override and restore |
| PWA | Manifest, icons, offline fallback and public asset caching |
| Database | SQLAlchemy models and Alembic migrations configured for Supabase PostgreSQL |

## Verification

- Production Next.js build and TypeScript checks passed.
- The original integration tests covered shop-scoped dish changes, photos, order history and stale carts, multi-shop pricing and idempotency, collection-code verification, theme publishing and scheduling, and origin checks. The current test suite requires a separate PostgreSQL test database.
- Five Chromium browser tests passed. They cover creating, editing and removing dishes at 320 CSS pixels, storefront layouts at 320–430 CSS pixels, two-shop OTP ordering through pickup, festival theme publishing and reset, and PWA manifest, icons and offline fallback.

## Remaining production work

- Verify with a running PostgreSQL service, real Android hardware and iPhone Safari.
- Integrate an SMS provider, Razorpay and signed payment webhooks. Add payment recovery, refunds, taxes, commissions, settlements and reporting.
- Add signed table QR generation, kitchen and public pickup displays, and push delivery. The initial order and admin updates use periodic refresh.
- Expand shop administrator account management. Add translations, reviews, loyalty, analytics and the remaining branding and feature flag controls.
- Complete production infrastructure, observability, operational security, and credential setup before accepting live orders.
