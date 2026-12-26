"use client";

import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { Store } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, type CSSProperties } from "react";
import { usePwaInstall } from "@/lib/pwa";
import { themeWallpaper } from "@/lib/festival-wallpapers";
import { isStaffRole, roleHomePath, type StaffRole } from "@/lib/staff-routes";
import { navigateStorefront, storefrontNavigation } from "@/lib/storefront-navigation";
import { legalPath } from "@/lib/legal";
import { useCart, useDirectory, useOrderHistory, useStorefront, useUser } from "@/lib/queries";
import { AccountMenu } from "./account-menu";
import { AccountSettings } from "./account";
import { Admin } from "./admin";
import { Offers, ShopDirectory, ShopMenu } from "./catalog";
import { GlassToaster } from "./liquid-glass/glass-toast";
import { useLiquidRefraction } from "./liquid-glass/refraction-glass";
import { CartScreen, Checkout, CustomerLogin, Orders } from "./ordering";
import { OrderNotifications } from "./order-notifications";
import { LegalScreen } from "./legal";
import { RealtimeProvider } from "./realtime-provider";
import { Brand, Empty, FoodCourtLoading, Problem, readableInk, screenTheme } from "./shared";

export function Platform({ staffRole }: { staffRole?: StaffRole }) {
  return <RealtimeProvider><Workspace staffRole={staffRole} /></RealtimeProvider>;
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
  const store = useStorefront();
  // Start the directory beside branding. The screen observes this same query.
  useDirectory(!staffRole && (path === "/" || path === "/shops"));
  const cart = useCart();
  const user = useUser();
  // Warm only authenticated customers; active history is refreshed by realtime.
  useOrderHistory(user.data, false, true);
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
  const branding = store.data?.branding;
  const hasCartRail = !hideCustomerNav && cart.preview?.groups.some(group => path === `/shops/${group.shop.id}`);
  const isFocused = path === "/checkout" || path === "/login" || hideCustomerNav;
  const parts = path.split("/").filter(Boolean);
  const policyPath = legalPath(path);
  let screen;
  if (policyPath) screen = <LegalScreen path={policyPath} />;
  else if (path === "/account") screen = <AccountSettings />;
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
    if (!parts.length || path === "/shops") screen = <Suspense fallback={null}><SearchParamsRoute kind="shops" storeData={data} /></Suspense>;
    else if (path === "/offers") screen = <Offers data={data} />;
    else screen = <Empty title="That page isn't here" body="Return to the kitchens to keep browsing." icon={<Store />} href="/shops" action="Browse shops" />;
  }
  const palette = store.data?.theme;
  const appearance = palette ? {
    ...(!isAdmin ? screenTheme(palette) : {}),
    "--notification-fill": palette.tokens.primary,
    "--notification-ink": readableInk(palette.tokens.primary, palette.tokens["primary-foreground"]),
  } as CSSProperties : undefined;
  return <div className={`app-shell ${isAdmin ? "admin-shell" : ""}`} style={appearance}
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
    <main key={path} id="main" className={`main-wrap ${hasCartRail ? "with-cart-rail" : ""} ${isFocused ? "focused" : ""}`}>
      {screen}
    </main>
    {!hideCustomerNav && !isFocused && <BottomGlassNav path={path} cartCount={cart.preview?.count ?? 0} />}
    <GlassToaster title="Notifications" side="top" align="end" gather={false} className="glass-toaster-root" />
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
          const active = path === href || path.startsWith(href + "/");
          const count = href === "/cart" ? cartCount : 0;
          return (
            <ToolbarButton
              key={href}
              render={
                <Link
                  href={href}
                  prefetch={false}
                  onNavigate={event => navigateStorefront(event, href)}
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
