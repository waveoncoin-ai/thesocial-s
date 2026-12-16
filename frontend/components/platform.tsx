"use client";

import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { Store } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { usePwaInstall } from "@/lib/pwa";
import { themeWallpaper } from "@/lib/festival-wallpapers";
import { isStaffRole, roleHomePath, type StaffRole } from "@/lib/staff-routes";
import { storefrontNavigation } from "@/lib/storefront-navigation";
import { fetchDirectory, useCart, useStorefront, useUser } from "@/lib/queries";
import { AccountMenu } from "./account-menu";
import { AccountSettings } from "./account";
import { Admin } from "./admin";
import { Home, Offers, ShopDirectory, ShopMenu } from "./catalog";
import { GlassToaster } from "./liquid-glass/glass-toast";
import { useLiquidRefraction } from "./liquid-glass/refraction-glass";
import { CartScreen, Checkout, CustomerLogin, Orders } from "./ordering";
import { OrderNotifications } from "./order-notifications";
import { Brand, Empty, FoodCourtLoading, Problem, screenTheme } from "./shared";

export function Platform({ staffRole }: { staffRole?: StaffRole }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 15 * 60_000,
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}><Workspace staffRole={staffRole} /></QueryClientProvider>;
}

function SearchParamsRoute({
  kind,
  shopIdProp,
  storeData,
}: {
  kind: "login" | "cart" | "checkout" | "shops" | "shop";
  shopIdProp?: string;
  storeData?: ReturnType<typeof useStorefront>["data"];
}) {
  const search = useSearchParams();
  if (kind === "login") {
    const next = search.get("next");
    const destination = next === "account" ? "/account" : next === "checkout" ? "/checkout" : "/orders";
    return <CustomerLogin destination={destination} />;
  }
  if (kind === "cart") {
    return <CartScreen shopId={search.get("shop") ?? undefined} />;
  }
  if (kind === "checkout") {
    const paymentOrder = search.get("pay");
    const shopId = search.get("shop") ?? undefined;
    return paymentOrder ? <Orders id={paymentOrder} paymentView /> : <Checkout key={shopId} shopId={shopId} />;
  }
  if (kind === "shop" && shopIdProp) {
    return <ShopMenu key={shopIdProp} id={shopIdProp} />;
  }
  if (kind === "shops" && storeData) {
    return <ShopDirectory data={storeData} />;
  }
  return null;
}

function Workspace({ staffRole }: { staffRole?: StaffRole }) {
  const path = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const store = useStorefront();
  const cart = useCart();
  const user = useUser();
  const activeStaffRole = staffRole ?? (isStaffRole(user.data?.role) ? user.data.role : undefined);
  const isAdmin = !!staffRole;
  const hideCustomerNav = isAdmin || !!activeStaffRole;
  const homeHref = roleHomePath(activeStaffRole);
  usePwaInstall();
  useEffect(() => {
    if ("serviceWorker" in navigator && window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => { /* Ordering remains available online. */ });
    }
  }, []);
  useEffect(() => {
    if (!store.data || hideCustomerNav) return;
    void queryClient.prefetchQuery({
      queryKey: ["directory"],
      queryFn: () => fetchDirectory(queryClient),
      staleTime: 60_000,
    });
    const timer = window.setTimeout(() => {
      for (const target of ["/shops", "/cart", "/orders", "/offers", "/account"]) {
        router.prefetch(target);
      }
      for (const shop of store.data.shops) {
        router.prefetch(`/shops/${shop.id}`);
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [store.data, hideCustomerNav, queryClient, router]);
  const branding = store.data?.branding;
  const hasCartRail = !hideCustomerNav && cart.data?.groups.some(group => path === `/shops/${group.shop.id}`);
  const isFocused = path === "/checkout" || path === "/login" || hideCustomerNav;
  const parts = path.split("/").filter(Boolean);
  let screen;
  if (path === "/account") screen = <AccountSettings />;
  else if (staffRole) screen = <Admin key={path} role={staffRole} storefront={store.data} />;
  else if (path === "/login") screen = <Suspense fallback={null}><SearchParamsRoute kind="login" /></Suspense>;
  else if (path === "/cart") screen = <Suspense fallback={null}><SearchParamsRoute kind="cart" /></Suspense>;
  else if (path === "/checkout") screen = <Suspense fallback={null}><SearchParamsRoute kind="checkout" /></Suspense>;
  else if (path === "/orders") screen = <Orders />;
  else if (parts[0] === "orders" && parts.length === 2) screen = <Orders id={parts[1]} />;
  else if (parts[0] === "shops" && parts.length === 2) screen = <Suspense fallback={null}><SearchParamsRoute kind="shop" shopIdProp={parts[1]} /></Suspense>;
  else if (store.isPending) screen = <FoodCourtLoading />;
  else if (store.error) screen = <Problem message={store.error.message} retry={() => store.refetch()} />;
  else {
    const data = store.data;
    if (!parts.length) screen = <Home data={data} />;
    else if (path === "/shops") screen = <Suspense fallback={null}><SearchParamsRoute kind="shops" storeData={data} /></Suspense>;
    else if (path === "/offers") screen = <Offers data={data} />;
    else screen = <Empty title="That page isn't here" body="Return to the food court to keep browsing." icon={<Store />} href="/" action="Back to home" />;
  }
  return <div className={`app-shell ${isAdmin ? "admin-shell" : ""}`} style={!isAdmin && store.data ? screenTheme(store.data.theme) : undefined}
    data-glass-palette=""
    data-festival-wallpaper={!isAdmin && store.data ? themeWallpaper(store.data.theme) ?? undefined : undefined}
    data-theme-colours={!isAdmin && store.data && store.data.theme.id !== "default" ? "" : undefined}
    data-font={store.data?.theme.tokens.font === "serif" && !isAdmin ? "serif" : "sans"}>
    <header className="topbar festival-header">
      <div className="topbar-inner">
        <Brand name={branding?.name} href={homeHref} />
        <div className="topbar-actions">
          <OrderNotifications />
          <AccountMenu />
        </div>
      </div>
    </header>
    <main id="main" className={`main-wrap ${hasCartRail ? "with-cart-rail" : ""} ${isFocused ? "focused" : ""}`}>
      {screen}
    </main>
    {!hideCustomerNav && !isFocused && <BottomGlassNav path={path} cartCount={cart.data?.count ?? 0} />}
    <GlassToaster title="Notifications" side="top" align="end" className="glass-toaster-root" />
  </div>;
}

function BottomGlassNav({
  path,
  cartCount,
}: {
  path: string;
  cartCount: number;
}) {
  const pillRef = useRef<HTMLDivElement>(null);
  useLiquidRefraction(pillRef, {
    scale: -72,
    chroma: 6,
    border: 0.16,
    mapBlur: 5,
    blur: 1.5,
    saturate: 1.65,
    radius: 25,
    fallbackBlur: 16,
  });

  function trackGlare(clientX: number, clientY: number) {
    const el = pillRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    el.style.setProperty("--gx", `${(((clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${(((clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
  }

  return (
    <nav className="bottom-nav" aria-label="Main navigation">
      <Toolbar
        ref={pillRef}
        orientation="horizontal"
        loop
        aria-label="Main navigation"
        className="bottom-glass-nav"
        onPointerMove={e => { if (e.pointerType === "mouse") trackGlare(e.clientX, e.clientY); }}
        onPointerDown={e => trackGlare(e.clientX, e.clientY)}
      >
        {storefrontNavigation.map(({ title, href, icon: Icon }) => {
          const active = path === href || (href !== "/" && path.startsWith(href + "/"));
          const count = href === "/cart" ? cartCount : 0;
          return (
            <ToolbarButton
              key={href}
              render={
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`bottom-glass-item ${active ? "is-active" : ""}`}
                >
                  <span className="bottom-glass-icon">
                    <Icon size={17} strokeWidth={active ? 2.3 : 1.9} aria-hidden="true" />
                    {count > 0 && <i className="cart-badge" aria-label={`${count} items`}>{Math.min(count, 99)}</i>}
                  </span>
                  <span>{title}</span>
                </Link>
              }
            />
          );
        })}
      </Toolbar>
    </nav>
  );
}
