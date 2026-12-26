"use client";

import Link from "next/link";
import { navigateStorefront } from "@/lib/storefront-navigation";
import { ArrowLeft, RefreshCw, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "./ui/button";
import type { Shop, Theme } from "@/lib/api";
import { themeWallpaper, wallpaperPath } from "@/lib/festival-wallpapers";

const images = new Set(["pizza", "chaat", "noodles", "burger", "curry", "dessert"]);
const brandLogo = "/the-socials-logo.png";
const defaultBrandName = "The Social's";

export function FoodPhoto({ food, className = "" }: { food: string; className?: string }) {
  return <span aria-hidden="true" className={`food-photo food-${images.has(food) ? food : "curry"} ${className}`} />;
}

export function ShopPhoto({ shop, className = "" }: { shop?: Shop; className?: string }) {
  const [failed, setFailed] = useState<string>();
  const src = shop?.photo_url;
  return src && src !== failed
    ? <img className={`food-photo shop-cover-photo ${className}`} src={src} width={320} height={200} loading="lazy" decoding="async" alt="" onError={() => setFailed(src)} />
    : <FoodPhoto food={shop?.photo ?? "curry"} className={className} />;
}

export function DishPhoto({ src, alt = "", onError }: { src: string; alt?: string; onError?: () => void }) {
  return <img className="dish-photo" src={src} alt={alt} width={80} height={80} loading="lazy" decoding="async" onError={onError} />;
}

export function Brand({ name = defaultBrandName, href = "/shops" }: { name?: string; href?: string }) {
  return <Link href={href} className="brand" aria-label={`${name} shops`}>
    <img className="brand-logo" src={brandLogo} width={56} height={56} alt="" />
    <strong>{name}</strong>
  </Link>;
}

export function FoodCourtLoading() {
  return <div className="food-court-loading" role="status">
    <h1>Getting your food ready!</h1>
    <div className="loading-brand">
      <img src={brandLogo} width={44} height={44} alt="" />
      <strong>{defaultBrandName}</strong>
    </div>
  </div>;
}

// Keep the palette ink when it already has sufficient contrast.
export function readableInk(fill: string | number, ink: string | number) {
  function luminance(color: string | number) {
    if (typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color)) return null;
    const [r, g, b] = [1, 3, 5].map(i => {
      const c = parseInt(color.slice(i, i + 2), 16) / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
  }
  const a = luminance(fill), b = luminance(ink);
  if (a === null || b === null || (Math.max(a,b) + .05) / (Math.min(a,b) + .05) >= 4.5) return ink;
  return a > .179 ? "#000000" : "#ffffff";
}

export function screenTheme(theme: Theme): CSSProperties {
  const style = Object.fromEntries(Object.entries(theme.tokens).filter(([key]) => key !== "wallpaper").map(([key, value]) => [
    `--${key}`, key === "radius" ? `${value}px` : value,
  ]));
  for (const fill of ["primary", "secondary", "header"]) {
    const key = fill + "-foreground";
    style["--" + key] = readableInk(theme.tokens[fill], theme.tokens[key]);
  }
  style["--foreground"] = readableInk(theme.tokens.background, theme.tokens.foreground);
  const wallpaper = themeWallpaper(theme);
  if (wallpaper) {
    style["--festival-wallpaper"] = `url("${wallpaperPath(wallpaper)}")`;
    if (wallpaper === "uttarayan") style["--festival-tile-width"] = "clamp(560px, 100vw, 740px)";
  }
  return style as CSSProperties;
}

export function PageTitle({ title, eyebrow, back, children }: { title: string; eyebrow?: string; back?: string; children?: ReactNode }) {
  return <div className="page-title">
    {back && <Link href={back} prefetch={back === "/orders" ? false : undefined} onNavigate={back === "/orders" ? event => navigateStorefront(event, back) : undefined} className="icon-link back-link" aria-label="Go back"><ArrowLeft size={20} /></Link>}
    <div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1></div>{children}
  </div>;
}

export function Pending({ label = "Loading…" }: { label?: string }) {
  return <div className="pending" role="status"><div /><div /><div /><span>{label}</span></div>;
}

export function EditorSheet({ title, pending, close, children }: {
  title: string; pending: boolean; close: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);
  return <dialog ref={dialog} className="sheet stack dish-sheet" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!pending) close(); }}>
    <div className="section-heading">
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="icon-link" aria-label="Close dialog" onClick={close} disabled={pending}><X size={22} /></button>
    </div>
    {children}
  </dialog>;
}

export function Problem({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="error-panel" role="alert"><p>{message}</p>
    {retry && <Button variant="outline" onClick={retry}><RefreshCw size={16} /> Try again</Button>}
  </div>;
}

export function Empty({ icon, title, body, action, href }: { icon: ReactNode; title: string; body: string; action?: string; href?: string }) {
  return <div className="empty"><span className="empty-icon">{icon}</span><h2>{title}</h2><p>{body}</p>
    {action && href && <Link className="button button-primary" href={href}>{action}</Link>}
  </div>;
}
