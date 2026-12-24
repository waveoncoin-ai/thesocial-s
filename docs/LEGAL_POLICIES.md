# Legal pages and customer acceptance

The storefront publishes `/legal`, `/terms-and-conditions`, `/privacy-policy`, `/refund-policy`, `/pickup-policy`, `/cookie-policy` and `/contact`. The sign-in checkbox is unchecked by default. The API requires explicit acknowledgement of the current version, records it after successful OTP verification, and records an audit event. Existing signed-in customers retain access to past orders; they must accept the current version before placing a new order. The migration `f1b2c3d4e5f7` adds nullable columns and does **not** fabricate prior acceptance.

Before publicly releasing these pages, populate the following public Vercel variables (or `frontend/.env.local` for local testing), then rebuild. Blank fields intentionally display `To be provided by the operator` rather than an invented identity or contact:

- `NEXT_PUBLIC_LEGAL_OPERATOR_NAME`
- `NEXT_PUBLIC_LEGAL_BUSINESS_ADDRESS`
- `NEXT_PUBLIC_LEGAL_SUPPORT_EMAIL`, `NEXT_PUBLIC_LEGAL_SUPPORT_PHONE`
- `NEXT_PUBLIC_LEGAL_GRIEVANCE_NAME`, `NEXT_PUBLIC_LEGAL_GRIEVANCE_EMAIL`, `NEXT_PUBLIC_LEGAL_GRIEVANCE_PHONE`

Confirm the legal operator's registered identity, each seller's required disclosures, actual data retention/deletion procedures, provider contracts and complaint handling process before production. The refund policy follows the owner's instruction: vendors handle cancellations/refunds case by case without limiting applicable statutory rights. The website does not initiate refunds or bank settlement. Do not publish misleading contact or service commitments; have these drafts reviewed for the actual business and applicable consumer/data-protection obligations. See the [Consumer Protection (E-Commerce) Rules, 2020](https://consumeraffairs.nic.in/sites/default/files/E%20commerce%20rules.pdf) and [DPDP commencement notification](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf).

Deploy backend migrations and frontend together during a brief release window; older clients cannot sign in against the new API without acceptance. When changing policies, update the content and `LEGAL_VERSION` in both `backend/app/legal.py` and `frontend/lib/legal.ts`, and deploy both together. Do not overwrite historical acceptance audit events.
