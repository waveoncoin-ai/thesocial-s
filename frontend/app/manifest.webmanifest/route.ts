import type { Storefront } from "@/lib/api";

export async function GET() {
  const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";
  const storefront = await fetch(`${backend}/api/v1/storefront`, {
    cache: "no-store",
    signal: AbortSignal.timeout(2500),
  })
    .then(response => (response.ok ? (response.json() as Promise<Storefront>) : null))
    .catch(() => null);
  const name = storefront?.branding.name ?? "The Social's";
  const background = storefront?.theme.tokens.background ?? "#FFF7ED";
  return Response.json(
    {
      id: "/shops",
      name,
      short_name: name.slice(0, 20),
      description: "Browse the food court and order from multiple kitchens.",
      start_url: "/shops",
      scope: "/",
      display: "standalone",
      orientation: "portrait",
      background_color: background,
      theme_color: background,
      icons: [
        { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
      shortcuts: [
        { name: "Browse shops", url: "/shops" },
        { name: "My orders", url: "/orders" },
      ],
    },
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" } },
  );
}
