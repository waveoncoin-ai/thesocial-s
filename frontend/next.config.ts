import type { NextConfig } from "next";
import { staffRoutes } from "./lib/staff-routes";

// The local API uses port 8000. Docker and the local launcher can override it.
const configuredBackend = process.env.BACKEND_URL?.trim().replace(/\/+$/, "");
if (process.env.VERCEL_ENV === "production" && !configuredBackend?.startsWith("https://")) {
  throw new Error("Set BACKEND_URL to the Render service's HTTPS origin.");
}
const backend = configuredBackend || "http://127.0.0.1:8000";
// WebSockets go directly to the public backend rather than through a Vercel rewrite.
// Only its origin (not credentials or other server environment values) is bundled.
const realtime = new URL(process.env.NEXT_PUBLIC_REALTIME_ORIGIN?.trim() || backend);
if (!["https:", "http:"].includes(realtime.protocol) || realtime.username || realtime.password) {
  throw new Error("NEXT_PUBLIC_REALTIME_ORIGIN must be a public HTTP(S) backend origin.");
}
if (realtime.hostname === "backend") realtime.hostname = "127.0.0.1";
const envHosts = [process.env.DEV_ALLOWED_ORIGINS, process.env.FOODCOURT_DEV_HOSTS]
  .flatMap(value => (value ?? "").split(","))
  .map(host => host.trim())
  .filter(Boolean);

const config: NextConfig = {
  env: { NEXT_PUBLIC_REALTIME_ORIGIN: realtime.origin },
  allowedDevOrigins: [...new Set(["127.0.0.1", ...envHosts])],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...(process.env.VERCEL_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
            : []),
        ],
      },
      ...["/festival-palettes/:path*", "/menu-sheet.webp", "/the-socials-logo.png", "/social-alert.wav"].map(source => ({
        source, headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      })),
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, must-revalidate" }] },
      ...Object.values(staffRoutes).map(source => ({
        source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      })),
    ];
  },
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${backend}/api/v1/:path*` }];
  },
};

export default config;
