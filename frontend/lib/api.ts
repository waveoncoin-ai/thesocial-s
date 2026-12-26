export type Shop = {
  id: string; name: string; cuisine: string; photo: string; photo_url?: string | null; description: string;
  stall: string; active: boolean; accepting: boolean;
  upi_enabled: boolean; upi_id?: string | null; upi_mcc?: string | null;
  login_email?: string | null;
};
export type Option = { id: string; name: string; price: number };
export type Product = {
  id: string; shop_id: string; name: string; description: string; category: string;
  price: number; photo: string; photo_url: string | null; dietary: string[]; options: Option[]; available: boolean;
};
export type Offer = { id: string; shop_id: string; title: string; description: string; percent: number; minimum: number };
export type ShopOffer = Offer & { active: boolean };
export type Craving = { id: string; name: string; min_price: number | null; sort_order: number; photo: string; photo_url: string | null; active: boolean };
export type Theme = { id: string; name: string; decoration: string; preset: boolean; state: string; tokens: Record<string, string | number> };
export type Branding = { name: string; tagline: string; headline: string; intro: string; shop_label: string };
export type Storefront = { branding: Branding; theme: Theme; shops: Shop[]; offers: Offer[]; cravings?: Craving[] };
export type Menu = { shop: Shop; products: Product[]; offers: Offer[] };
export type Directory = { shops: Shop[]; menus: Record<string, Menu> };
export type Search = { shops: Shop[]; products: Product[] };
export type Line = { id: string; product_id: string; name: string; quantity: number; options: Option[]; option_ids?: string[]; note: string; unit_price: number; total: number; available: boolean; photo_url?: string | null };
export type CartGroup = { shop: Shop; items: Line[]; count: number; subtotal: number; discount: number; total: number; ready: boolean };
export type Cart = { groups: CartGroup[]; count: number; subtotal: number; discount: number; total: number; ready: boolean };
type ShopCartSummary = Pick<CartGroup, "count" | "total" | "ready">;
type CartResponse = Omit<Cart, "groups"> & {
  groups: (Omit<CartGroup, keyof ShopCartSummary> & Partial<ShopCartSummary>)[];
};
export type User = { id?: string; role: "customer" | "shop_admin" | "super_admin"; name?: string | null; email: string | null; phone: string | null; shop_id: string | null; password_change_required?: boolean; legal_version?: string | null; legal_accepted_at?: string | null };
export type Status = "received" | "accepted" | "ready" | "completed";
export type ShopOrder = { id: string; order_id: string; order_number?: number | null; business_date?: string | null; shop_id: string; shop_name: string; stall: string; status: Status; items: Line[]; subtotal: number; discount: number; updated_at: string;
  payment_status: "pending" | "confirmed" | "not_required";
  upi_payment?: { payee: string; uri: string; qr_url: string; qr_data_url?: string };
  upi_payee?: string; upi_bank_reference?: string | null;
  customer_name?: string | null; customer_phone?: string | null;
};
export type Order = { id: string; order_number?: number | null; business_date?: string | null; subtotal: number; discount: number; total: number; created_at: string; paid_at: string | null; shops: ShopOrder[] };
export type AdminShop = Shop & { prep_minutes?: number };
export type Dashboard = {
  shops: AdminShop[]; products: Product[]; orders: ShopOrder[]; offers?: ShopOffer[];
  shop_logins_enabled?: boolean; shop_prep_time_removed?: boolean;
};

// Older running APIs require this field for shop creation and storefront edits.
export function legacyPrepFields(required: boolean, savedMinutes = 15) {
  if (!required) return {};
  return { prep_minutes: savedMinutes > 0 ? savedMinutes : 15 };
}

export function indianDigits(value?: string | null): string | null {
  if (!value) return null;
  const cleaned = value.trim().replace(/[\s\-()]+/g, "");
  const digits = cleaned.startsWith("+91")
    ? cleaned.slice(3)
    : cleaned.length === 12 && cleaned.startsWith("91")
      ? cleaned.slice(2)
      : cleaned;
  return /^[0-9]{10}$/.test(digits) ? digits : null;
}

export function formatIndianPhone(value?: string | null): string | null {
  const digits = indianDigits(value);
  if (digits) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  return value?.trim() || null;
}

export function telPhoneHref(value?: string | null): string | null {
  const digits = indianDigits(value);
  return digits ? `tel:+91${digits}` : null;
}

export type AnalyticsPeriod = "today" | "7d" | "30d" | "90d" | "all";
export type AnalyticsTotals = {
  orders: number; completed: number; paid_orders: number; pending_orders: number; unrecorded_payment_orders: number;
  order_value: number; sales: number; pending_value: number; paid_discounts: number; units_sold: number;
};
export type AnalyticsProduct = { id: string; shop_id: string; shop_name: string; name: string; units: number; subtotal: number };
export type AnalyticsReport = {
  start: string | null; end: string;
  totals: AnalyticsTotals;
  shops: (AnalyticsTotals & { id: string; name: string; stall: string })[];
  trend: { label: string; orders: number; sales: number }[];
  products: AnalyticsProduct[];
  ordered_products?: AnalyticsProduct[];
  recent: { id: string; order_id: string; order_number?: number | null; business_date?: string | null; shop_name: string; status: Status; payment: "confirmed" | "pending" | "unrecorded" | "no_charge"; total: number; placed_at: string }[];
};
export type Schedule = { id: string; theme_id: string; starts_at: string; ends_at: string };
export type ThemeAdmin = {
  schedule_drafts?: boolean;
  wallpaper_palettes?: boolean;
  themes: Theme[]; active_id: string; published_id: string; schedules: Schedule[];
  events: { id: number; previous_id: string; theme_id: string; action: string; created_at: string }[];
};
export type SuperSecurityEvent = { id: number; action: string; created_at: string };
export type SuperSecurityStatus = {
  email: string | null;
  active_sessions: number;
  last_password_change_at: string | null;
  recent_events: SuperSecurityEvent[];
};

// Human-facing references repeat every business day. Never use them as API IDs.
export function orderReference(number: number | null | undefined, id: string) {
  return Number.isSafeInteger(number) && number! > 0 ? String(number).padStart(3, "0") : id.slice(0, 6).toUpperCase();
}

const orderDateFormatter = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const businessDateFormatter = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
export const orderPlacedAt = (createdAt: string) => orderDateFormatter.format(new Date(createdAt));
export const orderBusinessDay = (day: string) => businessDateFormatter.format(new Date(day + "T00:00:00Z"));

// Asia/Kolkata (UTC+05:30) business day rolls over at 03:00 AM IST (shifted UTC+02:30 -> 00:00 UTC).
const BUSINESS_DAY_SHIFT_MS = 2.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export function currentBusinessDate(nowMs = Date.now()): string {
  return new Date(nowMs + BUSINESS_DAY_SHIFT_MS).toISOString().slice(0, 10);
}
export function msUntilNextBusinessDay(nowMs = Date.now()): number {
  const shifted = nowMs + BUSINESS_DAY_SHIFT_MS;
  const elapsed = ((shifted % DAY_MS) + DAY_MS) % DAY_MS;
  return DAY_MS - elapsed;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export async function api<T>(path: string, method: Method = "GET", data?: object, signal?: AbortSignal): Promise<T> {
  const unavailable = () => new ApiError(0, "Could not reach the server. Try again in a moment.");
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, method === "GET" ? 12000 : 30000);
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  let response: Response;
  let result;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers: data ? { "Content-Type": "application/json" } : undefined,
      body: data ? JSON.stringify(data) : undefined,
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
    result = await response.json().catch(error => {
      if (response.ok || controller.signal.aborted) throw error;
      return {};
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (controller.signal.aborted) throw new ApiError(408, method === "GET"
      ? "The request timed out. Please refresh."
      : "The result is unknown. Check the current status before trying again.");
    throw unavailable();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
  if (!response.ok) {
    const message = typeof result.detail === "string" ? result.detail
      : Array.isArray(result.detail) ? "Check the details entered and try again."
      : "The service could not be reached. Try again.";
    throw new ApiError(response.status, message);
  }
  return result as T;
}

export async function cartRequest(path: string, method: Method = "GET", data?: object) {
  const cart = await api<CartResponse>(path, method, data);
  const groups: CartGroup[] = cart.groups.map(group => ({
    ...group,
    count: group.count ?? group.items.reduce((sum, line) => sum + line.quantity, 0),
    total: group.total ?? group.subtotal - group.discount,
    ready: group.ready ?? (group.items.length > 0 && group.items.every(line => line.available)),
  }));
  return { ...cart, groups };
}

const currencyWhole = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0, minimumFractionDigits: 0 });
const currencyPaise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 2 });
export const rupees = (paise: number) => (paise % 100 === 0 ? currencyWhole : currencyPaise).format(paise / 100);
export const statusLabel: Record<Status, string> = {
  received: "Order received", accepted: "Accepted",
  ready: "Ready for pickup", completed: "Collected",
};
