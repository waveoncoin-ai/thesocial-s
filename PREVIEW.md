# The Social's local preview

The original checkout remains at bcdbdeaa029486ce070060e39d3a78c9f85c05c1. The sibling socials-baseline-bcdbdea.zip contains its tracked files. No Git metadata, production environment files or customer data were copied to this project. To revert, use the original checkout and retire this preview. Do not reset the user's working tree. The archive contains source only.

## Coverage of the 32 items

- Performance (7). Redis is optional for public catalog responses only. A new generation invalidates writes, with 15 seconds of expiry protection. Remote suggestions wait 220 ms, local suggestions stay immediate. Shop covers use lazy loading and reserved dimensions. Existing WebP conversion is retained. History uses a customer-scoped cursor after 50 rows, with 20 per additional page. A join fetches all child shops for the page without N+1 reads. Optional Brotli handles larger public catalog JSON.
- UI (6). Kept the existing skeletons, optimistic cart controls, responsive grid and empty states. Added image dimensions to limit shifts and a short transition respecting reduced motion.
- Security (6). Preserved existing Argon2id, server-side environment secrets, role checks, SQLAlchemy parameters, request throttles and Secure HttpOnly SameSite cookies. This is not a full security audit.
- Scaling (6). The optional lab uses two API replicas behind a Swarm service VIP, PostgreSQL-backed sessions and carts, database event relay, and the existing queued push sender as a separate process. A circuit breaker skips Redis reads after three failures. Checkout keeps its user-scoped idempotency key. Process-local caches, socket connections and metrics remain local.
- Reliability (7). The lab schedules PostgreSQL dumps every 24 hours and checks archive contents. API logs have request IDs and rolling per-process p95 by route over up to 100 responses, measured to response headers. Set OTEL_EXPORTER_OTLP_TRACES_ENDPOINT to an internal HTTP collector ending in /v1/traces for optional batched OpenTelemetry server spans. The frontend API helper cancels reads after 12 seconds and writes after 30, without automatically repeating a write. Added backend and Chrome integration checks. Swarm rolls back failed service updates only. It cannot undo database migrations or restore data.

## Local verification

Next production build and TypeScript passed. 33 backend tests passed on a local PostgreSQL fixture including history scope, legal consent, authentication, UPI, WebSocket relay and cache outage simulation. Ten Chrome tests passed, including a simulated 51st order. The test client emitted one httpx deprecation warning. Checkout feedback took 252 ms while the POST was blocked. The QR appeared 56 ms after saving. Warm history took 425 ms and order details took 164 ms with refresh or detail responses blocked. Single-run local observations are not production latency guarantees.

## Optional isolated lab

Use a disposable single-node Swarm only. Docker was unavailable here. The lab has no published ports or external network access. Provider delivery and external tracing require separate test infrastructure. Do not copy a live .env. Never point the fixtures at production.

1. Build backend/Dockerfile.preview with backend as context, tag socials-preview-api with PREVIEW_TAG. Build frontend/Dockerfile with frontend as context and the same tag on socials-preview-web.
2. Supply temporary Swarm secrets db_password, pgpass (one libpq line db:5432:postgres:postgres: followed by the same random alphanumeric password) and preview_settings. The last is a dotenv file with an isolated APP_SECRET, HTTPS ALLOWED_ORIGINS, disposable test mail settings and a test VAPID key and subject. Leave database settings to the stack.
3. Review docker stack config -c stack.preview.yml. Use docker stack deploy -c stack.preview.yml socials-lab only in the disposable lab. Check that init exits successfully before routing any traffic. Use a private test proxy on the attachable network to route /api/v1/realtime/ws to backend:8000 and other traffic to frontend:3000.
4. Verify two replicas, WebSocket propagation, Redis outage recovery, OTLP delivery, a dump restore to a fresh database and a failed update using a new tag. The volume is on one machine. For real use, separate backup storage, restore drills, monitoring, secret rotation, controlled migrations and the hosting platform's rollback settings still need review. No Render, Vercel or Supabase settings changed.

## Additional browser improvements

Public wallpapers, logo, menu artwork and sound have a one-day HTTP cache with stale revalidation. Existing versioned food photos retain their immutable caching. The service worker still excludes API requests. Branding and directory queries start together on the storefront. Directory observers share a React Query key. Search suggestions share normalized search keys, and available menu data handles local filters. A quick initial socket handshake no longer repeats startup reads. Delayed connections, reconnections and vendor events still refresh the relevant data.

Lists with more than 30 orders or kitchens use measured, eight-row blocks with nearby rows rendered in advance. Show all keeps every loaded item mounted for find-in-page and keyboard navigation. Large dish grids defer offscreen rendering while keeping search anchors. Failed menu and pagination reads have retry controls. Buttons darken on press with optional motion. Shared CSS variables control spacing, targets, focus, feedback and errors. Solid six-digit primary, secondary, header and background palette colors get contrasting text when the provided pair falls below 4.5 to 1. This does not certify every image, translucent overlay or custom palette.
