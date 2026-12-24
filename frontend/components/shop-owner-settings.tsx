"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, CreditCard, Image, KeyRound, Pencil, Plus, Tag, Trash2, Utensils } from "lucide-react";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { api, legacyPrepFields, rupees, type AdminShop, type Shop, type ShopOffer } from "@/lib/api";
import { photoFormats, usePhotoDraft } from "@/lib/photo-draft";
import { useCartClient } from "./cart-provider";
import { toast } from "./liquid-glass/glass-toast";
import { EditorSheet, FoodPhoto, Problem } from "./shared";
import { Button } from "./ui/button";

type Refresh = () => Promise<void>;
type OfferAction = { kind: "add" } | { kind: "edit" | "remove"; offer: ShopOffer };

export function ShopOwnerSettings({ shop, offers, openMenu, canChangePassword }: {
  shop: AdminShop; offers: ShopOffer[]; openMenu: () => void; canChangePassword: boolean;
}) {
  const client = useQueryClient();
  const cartClient = useCartClient();
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["dashboard"] }),
      client.invalidateQueries({ queryKey: ["storefront"] }),
      client.invalidateQueries({ queryKey: ["directory"] }),
      client.invalidateQueries({ queryKey: ["shop", shop.id] }),
      client.invalidateQueries({ queryKey: ["search"] }),
      cartClient.invalidateQueries({ queryKey: ["cart"] }),
    ]);
  }
  return <>
    <ShopProfile shop={shop} refresh={refresh} />
    <ShopPayments shop={shop} refresh={refresh} />
    <ShopOffers shop={shop} offers={offers} refresh={refresh} />
    {canChangePassword && <ShopPassword />}
    <Button variant="outline" onClick={openMenu}><Utensils size={16} aria-hidden="true" /> Manage menu dishes</Button>
  </>;
}

export function ShopPassword({ requiredChange = false }: { requiredChange?: boolean }) {
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [mismatch, setMismatch] = useState(false);
  const save = useMutation({
    gcTime: 0,
    mutationFn: (data: { current_password: string; new_password: string }) => api("/auth/shop-password", "PUT", data),
    onSuccess: async () => {
      form.current?.reset();
      await client.invalidateQueries({ queryKey: ["user"] });
    },
  });
  return <SettingsPanel icon={KeyRound}
    title={requiredChange ? "Change your initial password" : "Change password"}
    detail={requiredChange ? "Set a new password to open your shop dashboard" : "Protect your shop admin login"}
    open={requiredChange || undefined}>
    <form ref={form} className="stack" onSubmit={event => {
      event.preventDefault();
      if (save.isPending) return;
      const data = new FormData(event.currentTarget);
      const current = String(data.get("current_password") ?? "");
      const replacement = String(data.get("new_password") ?? "");
      if (replacement !== data.get("confirm_password")) {
        setMismatch(true);
        save.reset();
        return;
      }
      setMismatch(false);
      save.mutate({ current_password: current, new_password: replacement });
    }}>
      <fieldset className="stack" disabled={save.isPending}>
        <label className="form-field">Current password
          <input name="current_password" type="password" autoComplete="current-password" maxLength={128} required />
        </label>
        <label className="form-field">New password
          <input name="new_password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
        </label>
        <label className="form-field">Confirm new password
          <input name="confirm_password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
        </label>
        <p className="shop-login-hint">Use at least 8 characters. Other devices will be signed out.</p>
      </fieldset>
      {mismatch && <Problem message="The new passwords don’t match." />}
      {save.error && <Problem message={save.error.message} />}
      {save.isSuccess && <p role="status">Password changed. Use the new password next time you sign in.</p>}
      <Button type="submit" disabled={save.isPending}>{save.isPending ? "Updating…" : "Update password"}</Button>
    </form>
  </SettingsPanel>;
}

function SettingsPanel({ icon: Icon, title, detail, children, open }: {
  icon: (props: ComponentProps<typeof Image>) => ReactNode;
  title: string;
  detail: string;
  children: ReactNode;
  open?: boolean;
}) {
  return <details className="surface shop-owner-panel" open={open}>
    <summary>
      <span className="shop-owner-icon"><Icon size={19} aria-hidden="true" /></span>
      <span><strong>{title}</strong><small>{detail}</small></span>
      <ChevronDown className="shop-owner-chevron" size={18} aria-hidden="true" />
    </summary>
    <div className="shop-owner-body stack">{children}</div>
  </details>;
}

function ShopProfile({ shop, refresh }: { shop: AdminShop; refresh: Refresh }) {
  const image = usePhotoDraft(shop.photo_url?.replace("/api/v1/shops/", "/api/v1/admin/shops/"));
  const save = useMutation({
    mutationFn: async (form: FormData) => api<Shop>(`/admin/shops/${shop.id}/profile`, "PUT", {
      name: form.get("name"), cuisine: form.get("cuisine"), stall: form.get("stall"),
      description: form.get("description"),
      photo_base64: await image.encode(),
      ...legacyPrepFields(shop.prep_minutes !== undefined, shop.prep_minutes),
    }),
    onSuccess: async () => { await refresh(); image.reset(); },
  });
  return <SettingsPanel icon={Image} title="Storefront and About" detail="Cover photo and kitchen details">
    <form className="stack" onSubmit={event => { event.preventDefault(); if (!image.error && !save.isPending) save.mutate(new FormData(event.currentTarget)); }}>
      <fieldset className="stack" disabled={save.isPending}>
        <div className="dish-photo-field">
          <div className="shop-owner-cover">
            {image.preview ? <img src={image.preview} alt="Shop cover preview" /> : <FoodPhoto food={shop.photo} />}
          </div>
          <label className="form-field">Shop cover photo
            <input ref={image.input} type="file" accept={photoFormats.join(",")} onChange={event => image.choose(event.target.files?.[0])} />
          </label>
          <small>JPEG, PNG or WebP up to 5 MB.</small>
          {image.preview && <Button type="button" variant="outline" onClick={image.clear}>Remove cover photo</Button>}
          {image.error && <Problem message={image.error} />}
        </div>
        <label className="form-field">Shop name<input name="name" defaultValue={shop.name} maxLength={100} required /></label>
        <label className="form-field">Cuisine<input name="cuisine" defaultValue={shop.cuisine} maxLength={80} required /></label>
        <label className="form-field">Stand number<input name="stall" defaultValue={shop.stall} maxLength={20} required /></label>
        <label className="form-field">About this kitchen<textarea name="description" rows={4} defaultValue={shop.description} maxLength={1200} /></label>
      </fieldset>
      {save.error && <Problem message={save.error.message} />}
      {save.isSuccess && <p role="status">Storefront updated.</p>}
      <Button type="submit" disabled={save.isPending || Boolean(image.error)}>{save.isPending ? "Saving…" : "Save storefront"}</Button>
    </form>
  </SettingsPanel>;
}

function ShopPayments({ shop, refresh }: { shop: Shop; refresh: Refresh }) {
  const password = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const save = useMutation({
    gcTime: 0,
    mutationFn: (data: FormData) => api<{ upi_id: string | null; upi_mcc: string | null }>(`/admin/shops/${shop.id}/upi-settings`, "PUT", {
      upi_id: String(data.get("upi_id") ?? "").trim() || null,
      upi_mcc: String(data.get("upi_mcc") ?? "").trim() || null,
      current_password: String(data.get("current_password") ?? ""),
    }),
    onMutate: () => setNotice(null),
    onSuccess: async result => {
      await refresh();
      const message = result.upi_id
        ? `UPI ID added successfully: ${result.upi_id}`
        : "UPI ID removed successfully.";
      setNotice(message);
      toast.success(message, { duration: 4000 });
    },
  });
  return <SettingsPanel icon={CreditCard} title="UPI payment settings" detail={shop.upi_enabled ? "Set up" : "Setup needed"}>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      if (save.isPending) return;
      save.mutate(new FormData(event.currentTarget));
      if (password.current) password.current.value = "";
    }}>
      <fieldset className="stack" disabled={save.isPending}>
        <label className="form-field">Merchant UPI ID<input name="upi_id" defaultValue={shop.upi_id ?? ""} maxLength={100} autoCapitalize="none" autoComplete="off" spellCheck={false} /></label>
        <label className="form-field">Merchant category code (optional)<input name="upi_mcc" defaultValue={shop.upi_mcc ?? ""} maxLength={4} inputMode="numeric" pattern="[0-9]{4}" /></label>
        <label className="form-field">Current password
          <input ref={password} name="current_password" type="password" autoComplete="current-password" maxLength={128} required />
        </label>
      </fieldset>
      <p>Use your shop’s merchant UPI ID. This setting applies to new orders. Clear the ID to turn off UPI for new orders.</p>
      {save.error && <Problem message={save.error.message} />}
      {notice && (
        <div className="upi-saved-banner" role="status">
          <CheckCircle2 size={17} aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}
      <Button type="submit" disabled={save.isPending}>{save.isPending ? "Verifying…" : "Save UPI settings"}</Button>
    </form>
  </SettingsPanel>;
}

function ShopOffers({ shop, offers, refresh }: { shop: Shop; offers: ShopOffer[]; refresh: Refresh }) {
  const [action, setAction] = useState<OfferAction | null>(null);
  const [notice, setNotice] = useState("");
  const active = offers.filter(offer => offer.active).length;
  const endpoint = `/admin/shops/${shop.id}/offers`;

  async function saved(message: string) {
    await refresh();
    setAction(null);
    setNotice(message);
  }

  return <SettingsPanel icon={Tag} title="Offers" detail={`${active} active ${active === 1 ? "offer" : "offers"}`}>
    <Button type="button" variant="outline" onClick={() => setAction({ kind: "add" })}><Plus size={16} aria-hidden="true" /> Add offer</Button>
    {notice && <p role="status">{notice}</p>}
    {!offers.length && <p>Offers appear on your shop’s Offers tab when active.</p>}
    {offers.map(offer => <article className="shop-owner-offer stack" key={offer.id} aria-label={offer.title}>
      <div className="group-title">
        <h3>{offer.title}</h3><span className={`status ${offer.active ? "ready" : "sold-out"}`}>{offer.active ? "Active" : "Paused"}</span>
      </div>
      <p>{offer.percent}% off from {rupees(offer.minimum)}</p>
      {offer.description && <p>{offer.description}</p>}
      <div className="secondary-actions">
        <Button variant="outline" onClick={() => setAction({ kind: "edit", offer })}><Pencil size={15} aria-hidden="true" /> Edit offer</Button>
        <Button variant="ghost" className="dish-remove" onClick={() => setAction({ kind: "remove", offer })}><Trash2 size={15} aria-hidden="true" /> Remove</Button>
      </div>
    </article>)}
    {action?.kind === "remove" && <RemoveOffer path={`${endpoint}/${action.offer.id}`} offer={action.offer}
      close={() => setAction(null)} saved={() => saved("Offer removed.")} />}
    {(action?.kind === "add" || action?.kind === "edit") && <OfferEditor endpoint={endpoint} offer={action.kind === "edit" ? action.offer : undefined}
      close={() => setAction(null)} saved={() => saved("Offer saved.")} />}
  </SettingsPanel>;
}

function OfferEditor({ endpoint, offer, close, saved }: { endpoint: string; offer?: ShopOffer; close: () => void; saved: Refresh }) {
  const lastCreate = useRef<{ signature: string; id: string } | null>(null);
  const save = useMutation({
    mutationFn: (form: FormData) => {
      const body = {
        title: form.get("title"), description: form.get("description"), percent: Number(form.get("percent")),
        minimum: Math.round(Number(form.get("minimum")) * 100), active: form.has("active"),
      };
      if (offer) return api(`${endpoint}/${offer.id}`, "PUT", body);
      const signature = JSON.stringify(body);
      const id = lastCreate.current?.signature === signature ? lastCreate.current.id
        : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
      lastCreate.current = { signature, id };
      return api(endpoint, "POST", { ...body, request_id: id });
    },
    onSuccess: saved,
  });
  return <EditorSheet title={offer ? "Edit offer" : "Add offer"} pending={save.isPending} close={close}>
    <form className="stack" onSubmit={event => { event.preventDefault(); if (!save.isPending) save.mutate(new FormData(event.currentTarget)); }}>
      <fieldset className="stack" disabled={save.isPending}>
        <label className="form-field">Offer title<input name="title" defaultValue={offer?.title} required maxLength={80} /></label>
        <label className="form-field">Offer description<textarea name="description" defaultValue={offer?.description} rows={3} maxLength={600} /></label>
        <div className="dish-fields">
          <label className="form-field">Discount (%)<input name="percent" type="number" inputMode="numeric" min={1} max={100} defaultValue={offer?.percent} required /></label>
          <label className="form-field">Minimum order (₹)<input name="minimum" type="number" inputMode="decimal" min={0} max={21474836.47} step="0.01" defaultValue={(offer?.minimum ?? 0) / 100} required /></label>
        </div>
        <label className="dish-check"><input name="active" type="checkbox" defaultChecked={offer?.active ?? true} /> Show this offer to customers</label>
      </fieldset>
      {save.error && <Problem message={save.error.message} />}
      <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save offer"}</Button>
    </form>
  </EditorSheet>;
}

function RemoveOffer({ path, offer, close, saved }: { path: string; offer: ShopOffer; close: () => void; saved: Refresh }) {
  const remove = useMutation({ mutationFn: () => api(path, "DELETE"), onSuccess: saved });
  return <EditorSheet title="Remove offer?" pending={remove.isPending} close={close}>
    <p>Remove <strong>{offer.title}</strong> from your shop?</p>
    {remove.error && <Problem message={remove.error.message} />}
    <div className="secondary-actions">
      <Button variant="outline" onClick={close} disabled={remove.isPending}>Keep offer</Button>
      <Button className="dish-remove-confirm" onClick={() => remove.mutate()} disabled={remove.isPending}>Remove offer</Button>
    </div>
  </EditorSheet>;
}
