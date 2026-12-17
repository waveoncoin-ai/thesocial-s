"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChartNoAxesColumnIncreasing, Camera, ClipboardList, Eye, EyeOff, KeyRound, LogOut, Palette, Pencil, Plus, ShieldCheck, Sparkles, Store, Trash2, Utensils, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { ApiError, api, legacyPrepFields, rupees, type Branding, type Craving, type Dashboard, type Shop, type Storefront, type User } from "@/lib/api";
import { photoFormats, usePhotoDraft } from "@/lib/photo-draft";
import { useUser } from "@/lib/queries";
import type { StaffRole } from "@/lib/staff-routes";
import { AdminAnalytics } from "./admin-analytics";
import { Appearance } from "./appearance";
import { useCartClient } from "./cart-provider";
import { OrderQueue } from "./admin-orders";
import { useRealtimeConnected } from "./realtime-provider";
import { CravingCardView } from "./catalog";
import { toast } from "./liquid-glass/glass-toast";
import { MenuAdmin } from "./menu-admin";
import { Empty, EditorSheet, FoodPhoto, PageTitle, Pending, Problem, ShopPhoto } from "./shared";
import { ShopOwnerSettings, ShopPassword } from "./shop-owner-settings";
import { SuperAdminSecurity } from "./super-admin-security";
import { Button } from "./ui/button";

const superTabs = [
  { label: "Orders", icon: ClipboardList },
  { label: "Analytics", icon: ChartNoAxesColumnIncreasing },
  { label: "Shops", icon: Store },
  { label: "What's on your mind", icon: Sparkles },
  { label: "Appearance", icon: Palette },
  { label: "Security", icon: ShieldCheck },
];

const shopTabs = [
  { label: "Orders", icon: ClipboardList },
  { label: "Analytics", icon: ChartNoAxesColumnIncreasing },
  { label: "Menu", icon: Utensils },
  { label: "Shop", icon: Store },
];

function AdminLogin({ role }: { role: StaffRole }) {
  const client = useQueryClient();
  const superAdmin = role === "super_admin";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const signIn = useMutation({
    mutationFn: () => api<User>("/auth/admin", "POST", { email, password, expected_role: role }),
    onSuccess: user => {
      client.setQueryData(["user"], user);
      void client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  return <section className="auth-panel surface shop-admin-login">
    <span className="empty-icon">{superAdmin ? <ShieldCheck size={24} aria-hidden="true" /> : <Store size={24} aria-hidden="true" />}</span>
    <h1>{superAdmin ? "Super Admin" : "Shop Admin"} sign in</h1>
    <form className="stack" onSubmit={event => { event.preventDefault(); signIn.mutate(); }}>
      <label className="form-field">Email<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="form-field">Password<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
      {signIn.error && <Problem message={signIn.error.message} />}
      <Button type="submit" disabled={signIn.isPending}>Sign in</Button>
    </form>
  </section>;
}

export function Admin({ role, storefront }: { role: StaffRole; storefront?: Storefront }) {
  const user = useUser();
  const live = useRealtimeConnected();
  const client = useQueryClient();
  const router = useRouter();
  const superAdmin = role === "super_admin";
  const [view, setView] = useState("Orders");
  const [menuShopId, setMenuShopId] = useState<string>();
  const dashboard = useQuery({
    queryKey: ["dashboard", role, user.data?.email],
    queryFn: () => api<Dashboard>(`/admin/dashboard?expected_role=${role}`),
    enabled: user.data?.role === role && !user.data.password_change_required,
    refetchInterval: view === "Orders" ? live ? 30_000 : 4000 : false,
  });
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", "POST"),
    onSuccess: () => {
      for (const query of ["dashboard", "themes", "analytics"]) client.removeQueries({ queryKey: [query] });
      client.setQueryData(["user"], null);
      router.replace("/");
    },
  });
  if (user.isPending) return <Pending />;
  if (user.error) return <Problem message={user.error.message} retry={() => user.refetch()} />;
  if (user.data?.role !== role) return <AdminLogin role={role} />;
  if (user.data.password_change_required) return <div className="admin-area stack">
    {superAdmin ? <SuperAdminSecurity requiredChange email={user.data.email} /> : <ShopPassword requiredChange />}
    <Button variant="outline" onClick={() => logout.mutate()} disabled={logout.isPending}>Sign out</Button>
    {logout.error && <Problem message={logout.error.message} />}
  </div>;
  if (dashboard.isPending) return <Pending />;
  if (dashboard.error instanceof ApiError && [401, 403].includes(dashboard.error.status)) return <AdminLogin role={role} />;
  if (dashboard.error) return <Problem message={dashboard.error.message} retry={() => dashboard.refetch()} />;
  const shop = dashboard.data.shops.length === 1 ? dashboard.data.shops[0] : undefined;
  const openOrders = dashboard.data.orders.filter(order => order.status !== "completed").length;
  const availableViews = superAdmin ? superTabs : shopTabs;
  const signOut = <Button variant="outline" aria-label="Sign out" onClick={() => logout.mutate()} disabled={logout.isPending}>
    <LogOut size={17} aria-hidden="true" /><span className="hide-small">Sign out</span>
  </Button>;
  return <div className={`admin-area${superAdmin ? " super-admin-area" : " shop-admin-area"}`}>
    {superAdmin ? (
      <header className="shop-admin-header">
        <div>
          <p className="eyebrow">Management</p>
          <h1>Super Admin</h1>
          <p className="shop-admin-stand">{dashboard.data.shops.length} kitchens · {openOrders} open {openOrders === 1 ? "order" : "orders"}</p>
        </div>
        {signOut}
      </header>
    ) : (
      <header className="shop-admin-header">
        <div>
          <p className="eyebrow">Shop Admin</p>
          <h1>{shop?.name ?? "Shop dashboard"}</h1>
          {shop && <p className="shop-admin-stand">Stand {shop.stall}</p>}
        </div>
        {signOut}
      </header>
    )}
    {logout.error && <Problem message={logout.error.message} />}
    <div className={`admin-tabs${superAdmin ? " super-admin-tabs" : ""}`} role="group" aria-label="Dashboard sections">{availableViews.map(({ label, icon: Icon }) =>
      <button className={view === label ? "tab active" : "tab"} aria-pressed={view === label} key={label} type="button" onClick={() => setView(label)}>
        <Icon size={16} aria-hidden="true" /><span>{label}</span>
      </button>)}</div>
    {view === "Orders" && <OrderQueue dashboard={dashboard.data} showShop={superAdmin || dashboard.data.shops.length > 1} />}
    {view === "Analytics" && <AdminAnalytics shops={dashboard.data.shops} superAdmin={user.data.role === "super_admin"} email={user.data.email} />}
    {view === "Menu" && <MenuAdmin dashboard={dashboard.data} initialShopId={menuShopId} onBack={superAdmin ? () => setView("Shops") : undefined} />}
    {(view === "Shop" || view === "Shops") && <ShopAdmin dashboard={dashboard.data} superAdmin={superAdmin}
      isOwner={user.data.role === "shop_admin"} openMenu={shopId => { if (shopId) setMenuShopId(shopId); setView("Menu"); }} />}
    {view === "What's on your mind" && superAdmin && <MindAdmin />}
    {view === "Appearance" && (storefront
      ? <><Appearance storefront={storefront} /><BrandEditor branding={storefront.branding} /></>
      : <Pending label="Loading appearance settings…" />)}
    {view === "Security" && superAdmin && <SuperAdminSecurity email={user.data.email} />}
  </div>;
}

function SuperShopForm({ shop, legacyPrepRequired = false, onSaved, onCancel }: {
  shop?: Shop;
  legacyPrepRequired?: boolean;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const image = usePhotoDraft(shop?.photo_url?.replace("/api/v1/shops/", "/api/v1/admin/shops/"));
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (data: FormData) => {
      const encoded = await image.encode();
      const body: Record<string, unknown> = {
        name: String(data.get("name") ?? "").trim(),
        cuisine: String(data.get("cuisine") ?? "").trim(),
        stall: String(data.get("stall") ?? "").trim(),
        description: String(data.get("description") ?? "").trim(),
      };
      if (encoded !== undefined) body.photo_base64 = encoded;
      if (shop) return api<Shop>(`/admin/shops/${shop.id}`, "PATCH", body);
      return api<Shop>("/admin/shops", "POST", {
        ...body, ...shopLoginFields(data), ...legacyPrepFields(legacyPrepRequired),
      });
    },
    onSuccess: () => {
      image.reset();
      onSaved();
    },
  });

  return <form
    className={shop ? "super-shop-form super-shop-edit stack" : "super-shop-form surface stack"}
    onSubmit={event => {
      event.preventDefault();
      if (!image.error && !save.isPending) save.mutate(new FormData(event.currentTarget));
    }}
  >
    <div className="section-heading">
      <h3>{shop ? `Edit ${shop.name}` : "New kitchen"}</h3>
      <button type="button" className="icon-link" aria-label={shop ? "Close shop editor" : "Close new kitchen form"} onClick={onCancel}><X size={18} /></button>
    </div>
    <fieldset className="stack" disabled={save.isPending}>
      <div className="dish-photo-field">
        <div className="shop-owner-cover">
          {image.preview ? <img src={image.preview} alt="Shop cover preview" /> : <FoodPhoto food={shop?.photo ?? "curry"} />}
        </div>
        <label className="form-field">Shop cover photo
          <input ref={image.input} type="file" accept={photoFormats.join(",")} onChange={event => image.choose(event.target.files?.[0])} />
        </label>
        <small>JPEG, PNG or WebP up to 5 MB.</small>
        {image.preview && <Button type="button" variant="outline" onClick={image.clear}>Remove cover photo</Button>}
        {image.error && <Problem message={image.error} />}
      </div>
      <label className="form-field">Shop name<input name="name" defaultValue={shop?.name ?? ""} required maxLength={100} placeholder="e.g. Spice Route" /></label>
      <label className="form-field">Cuisine<input name="cuisine" defaultValue={shop?.cuisine ?? ""} required maxLength={80} placeholder="e.g. Indian" /></label>
      <label className="form-field">Stand number<input name="stall" defaultValue={shop?.stall ?? ""} required maxLength={20} placeholder="e.g. B04" /></label>
      <label className="form-field">About this kitchen<textarea name="description" rows={3} defaultValue={shop?.description ?? ""} maxLength={1200} placeholder="Short story, signature items, or specialties" /></label>
      {!shop && <div className="shop-login-fields stack">
        <h4>Shop admin login</h4>
        <ShopLoginFields newShop />
      </div>}
    </fieldset>
    {save.error && <Problem message={save.error.message} />}
    <div className="super-shop-edit-actions">
      <Button type="button" variant="outline" onClick={onCancel} disabled={save.isPending}>Cancel</Button>
      <Button type="submit" disabled={save.isPending || Boolean(image.error)}>
        {save.isPending ? "Saving…" : shop ? "Save changes" : "Create shop"}
      </Button>
    </div>
  </form>;
}

function shopLoginFields(data: FormData) {
  return {
    login_email: String(data.get("login_email") ?? "").trim(),
    initial_password: String(data.get("initial_password") ?? ""),
  };
}

function ShopLoginFields({ newShop = false }: { newShop?: boolean }) {
  return <>
    <label className="form-field">Login email
      <input name="login_email" type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={180} />
    </label>
    <label className="form-field">Initial password
      <input
        name="initial_password"
        type="password"
        autoComplete="new-password"
        required
        pattern={newShop ? "(?=.*\\S).{8}" : undefined}
        title={newShop ? "Enter exactly 8 characters" : undefined}
        minLength={newShop ? undefined : 8}
        maxLength={newShop ? undefined : 128}
      />
    </label>
    <p className="shop-login-hint">{newShop ? "Use exactly 8 characters." : "Use at least 8 characters."} The shop owner must change it at first sign-in.</p>
  </>;
}

function SetUpShopLogin({ shop, close, onSaved }: { shop: Shop; close: () => void; onSaved: () => void }) {
  const save = useMutation({
    gcTime: 0,
    mutationFn: (data: FormData) => api(`/admin/shops/${encodeURIComponent(shop.id)}/login`, "POST", shopLoginFields(data)),
    onSuccess: onSaved,
  });
  return <EditorSheet title={`Set up login for ${shop.name}`} pending={save.isPending} close={close}>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      if (!save.isPending) save.mutate(new FormData(event.currentTarget));
    }}>
      <fieldset className="stack" disabled={save.isPending}><ShopLoginFields /></fieldset>
      {save.error && <Problem message={save.error.message} />}
      <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : "Create login"}</Button>
    </form>
  </EditorSheet>;
}

function DeleteShop({ shop, close, onDeleted }: { shop: Shop; close: () => void; onDeleted: (shop: Shop) => Promise<void> }) {
  const remove = useMutation({
    mutationFn: () => api(`/admin/shops/${encodeURIComponent(shop.id)}`, "DELETE"),
    onSuccess: () => onDeleted(shop),
  });
  const errorMessage = remove.error
    ? (remove.error instanceof ApiError && remove.error.status === 405
      ? "The backend server is still running an older version without the delete shop route. Stop the old backend/uvicorn process and restart the server."
      : remove.error.message)
    : null;
  return <EditorSheet title="Delete shop?" pending={remove.isPending} close={close}>
    <p>Delete <strong>{shop.name}</strong>? Its menu and offers will be removed from the food court, while past order records stay intact.</p>
    {errorMessage && <Problem message={errorMessage} />}
    <div className="dish-fields">
      <Button type="button" variant="outline" onClick={close} disabled={remove.isPending}>Cancel</Button>
      <Button type="button" className="dish-remove-confirm" onClick={() => remove.mutate()} disabled={remove.isPending}>
        <Trash2 size={15} aria-hidden="true" /> {remove.isPending ? "Deleting…" : "Confirm delete"}
      </Button>
    </div>
  </EditorSheet>;
}

function ShopAdmin({ dashboard, superAdmin, isOwner, openMenu }: {
  dashboard: Dashboard; superAdmin: boolean; isOwner: boolean; openMenu: (shopId?: string) => void;
}) {
  const client = useQueryClient();
  const cartClient = useCartClient();
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingShop, setDeletingShop] = useState<Shop | null>(null);
  const [loginShop, setLoginShop] = useState<Shop | null>(null);
  const [notice, setNotice] = useState("");
  async function refresh(shopId?: string) {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["dashboard"] }),
      client.invalidateQueries({ queryKey: ["storefront"] }),
      client.invalidateQueries({ queryKey: ["directory"] }),
      client.invalidateQueries({ queryKey: ["analytics"] }),
      client.invalidateQueries({ queryKey: ["search"] }),
      cartClient.invalidateQueries({ queryKey: ["cart"] }),
      ...(shopId ? [client.invalidateQueries({ queryKey: ["shop", shopId] })] : []),
    ]);
  }
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { active?: boolean; accepting?: boolean } }) => api<Shop>(`/admin/shops/${encodeURIComponent(id)}`, "PATCH", body),
    onSuccess: async (updated, variables) => {
      client.setQueriesData<Dashboard>({ queryKey: ["dashboard"] }, prev =>
        prev ? { ...prev, shops: prev.shops.map(item => (item.id === updated.id ? { ...item, ...updated } : item)) } : prev,
      );
      setNotice(`${updated.name} updated.`);
      toast.success(`${updated.name} updated.`);
      await refresh(variables.id);
    },
  });
  return <div className="stack">
    {superAdmin && (
      <div className="section-heading">
        <h2>Kitchens ({dashboard.shops.length})</h2>
        <Button type="button" disabled={!dashboard.shop_logins_enabled}
          onClick={() => { setCreating(!creating); setEditingId(null); }} variant={creating ? "outline" : "primary"}>
          {creating ? <><X size={16} /> Close</> : <><Plus size={16} /> Add a shop</>}
        </Button>
      </div>
    )}
    {superAdmin && !dashboard.shop_logins_enabled && <Problem message="Restart the backend to enable shop admin logins." />}
    {notice && <div role="status" className="toast">{notice}</div>}
    {creating && dashboard.shop_logins_enabled && <SuperShopForm
      legacyPrepRequired={!dashboard.shop_prep_time_removed}
      onCancel={() => setCreating(false)}
      onSaved={() => { setCreating(false); setNotice("Kitchen and shop admin login created."); void refresh(); }}
    />}
    {update.error && <Problem message={update.error.message} />}
    {superAdmin && dashboard.shops.length === 0 && !creating && (
      <Empty icon={<Store />} title="No kitchens yet" body="Add a shop to open your first food court stall." />
    )}
    {dashboard.shops.map(shop => <Fragment key={shop.id}>
      <article className={`surface admin-shop${superAdmin ? " super-shop-card" : " shop-settings-card"}`}>
        {superAdmin ? <>
          <div className="super-shop-head">
            <ShopPhoto shop={shop} className="super-shop-photo" />
            <div className="super-shop-info">
              <div className="group-title">
                <h2>{shop.name}</h2>
                <span className={`status ${!shop.active ? "sold-out" : shop.accepting ? "ready" : "awaiting-payment"}`}>
                  {!shop.active ? "Hidden" : shop.accepting ? "Open" : "Paused"}
                </span>
              </div>
              <p>Stand {shop.stall} · {shop.cuisine}</p>
            </div>
          </div>
          {shop.description && editingId !== shop.id && <p className="super-shop-desc">{shop.description}</p>}
          {dashboard.shop_logins_enabled && <p className="shop-login-status"><KeyRound size={15} aria-hidden="true" /> {shop.login_email
            ? <span>Login ID <strong>{shop.login_email}</strong></span>
            : <button type="button" className="icon-link" onClick={() => setLoginShop(shop)}>Set up login</button>}</p>}
        </> : <>
          <div className="shop-settings-heading">
            <ShopPhoto shop={shop} className="shop-settings-photo" />
            <div><h2>{shop.name}</h2><p>{shop.cuisine}</p></div>
          </div>
          <dl className="shop-settings-details">
            <div><dt>Accepts orders</dt><dd>{shop.active ? (shop.accepting ? "Open" : "Paused") : "Hidden from storefront"}</dd></div>
            <div><dt>UPI payments</dt><dd>{shop.upi_enabled ? "Set up" : "Setup needed"}</dd></div>
          </dl>
        </>}
        {superAdmin && editingId === shop.id ? (
          <SuperShopForm
            shop={shop}
            onCancel={() => setEditingId(null)}
            onSaved={() => { setEditingId(null); setNotice(`${shop.name} saved.`); toast.success(`${shop.name} saved.`); void refresh(shop.id); }}
          />
        ) : (
          <div className={superAdmin ? "super-shop-actions" : "shop-settings-actions"}>
            <Button type="button" variant={superAdmin || shop.accepting ? "outline" : "primary"} onClick={() => update.mutate({ id: shop.id, body: { accepting: !shop.accepting } })}
              disabled={update.isPending}>{shop.accepting ? "Pause orders" : "Resume orders"}</Button>
            {superAdmin && <Button type="button" variant="outline" onClick={() => update.mutate({ id: shop.id, body: { active: !shop.active } })} disabled={update.isPending}>{shop.active ? "Hide shop" : "Show shop"}</Button>}
            {superAdmin && <Button type="button" variant="outline" onClick={() => { setCreating(false); setDeletingShop(null); setEditingId(shop.id); }}>
              <Pencil size={15} aria-hidden="true" /> Edit
            </Button>}
            {superAdmin && <Button type="button" variant="outline" onClick={() => openMenu(shop.id)}>
              <Utensils size={15} aria-hidden="true" /> Manage menu
            </Button>}
            {superAdmin && <Button type="button" variant="outline" className="dish-remove super-shop-delete-btn" onClick={() => { setCreating(false); setEditingId(null); setDeletingShop(shop); }}>
              <Trash2 size={15} aria-hidden="true" /> Delete
            </Button>}
          </div>
        )}
      </article>
      {isOwner && <ShopOwnerSettings shop={shop} offers={dashboard.offers?.filter(offer => offer.shop_id === shop.id) ?? []}
        openMenu={() => openMenu(shop.id)} canChangePassword={Boolean(dashboard.shop_logins_enabled)} />}
    </Fragment>)}
    {loginShop && <SetUpShopLogin shop={loginShop} close={() => setLoginShop(null)} onSaved={() => {
      setLoginShop(null);
      setNotice("Shop admin login created.");
      void refresh(loginShop.id);
    }} />}
    {superAdmin && deletingShop && (
      <DeleteShop
        shop={deletingShop}
        close={() => setDeletingShop(null)}
        onDeleted={async deleted => {
          setDeletingShop(null);
          if (editingId === deleted.id) setEditingId(null);
          client.setQueriesData<Dashboard>({ queryKey: ["dashboard"] }, prev =>
            prev
              ? {
                  ...prev,
                  shops: prev.shops.filter(item => item.id !== deleted.id),
                  products: prev.products.filter(item => item.shop_id !== deleted.id),
                }
              : prev,
          );
          setNotice(`${deleted.name} deleted.`);
          toast.success(`${deleted.name} deleted.`);
          await refresh(deleted.id);
        }}
      />
    )}
  </div>;
}

function BrandEditor({ branding }: { branding: Branding }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (data: FormData) => api<Branding>("/admin/branding", "PUT", Object.fromEntries(data)),
    onSuccess: () => client.invalidateQueries({ queryKey: ["storefront"] }),
  });
  const labels = { name: "Food court name", tagline: "Tagline", headline: "Homepage heading", intro: "Homepage description", shop_label: "Shops navigation label" };
  return <form className="surface stack" onSubmit={event => { event.preventDefault(); save.mutate(new FormData(event.currentTarget)); }}>
    <h2><Utensils size={17} /> Storefront branding</h2>
    {(Object.keys(labels) as (keyof Branding)[]).map(key => <label className="form-field" key={key}>{labels[key]}<input name={key} defaultValue={branding[key]} required /></label>)}
    {save.error && <Problem message={save.error.message} />}
    {save.isSuccess && <p role="status">Branding saved. <Link href="/">View storefront</Link></p>}
    <Button type="submit" disabled={save.isPending}>Save branding</Button>
  </form>;
}

const maxMindBytes = 5 * 1024 * 1024;

async function optimizePng(file: File): Promise<Blob> {
  if (file.size <= 220 * 1024 && file.type === "image/png") return file;
  try {
    const image = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 512 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return file;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
      return png && (file.type !== "image/png" || png.size < file.size) ? png : file;
    } finally {
      image.close();
    }
  } catch {
    return file;
  }
}

function readPngBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("The PNG file could not be read. Choose it again."));
    reader.readAsDataURL(file);
  });
}

function MindAdmin() {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ["admin-cravings"], queryFn: () => api<Craving[]>("/admin/cravings") });
  const [editing, setEditing] = useState<Craving | "new" | null>(null);
  const [notice, setNotice] = useState("");

  async function refresh(message: string) {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["admin-cravings"] }),
      client.invalidateQueries({ queryKey: ["storefront"] }),
    ]);
    setNotice(message);
  }

  const toggle = useMutation({
    mutationFn: (item: Craving) => api<Craving>(`/admin/cravings/${item.id}`, "PATCH", { active: !item.active }),
    onSuccess: item => refresh(`${item.name} is now ${item.active ? "visible" : "hidden"} on the home page.`),
  });

  const remove = useMutation({
    mutationFn: (item: Craving) => api(`/admin/cravings/${item.id}`, "DELETE"),
    onSuccess: (_, item) => refresh(`${item.name} removed.`),
  });

  if (list.isPending) return <Pending label="Loading What's on your mind cards…" />;
  if (list.error) return <Problem message={list.error.message} retry={() => list.refetch()} />;

  const items = list.data ?? [];

  return <div className="stack">
    <div className="section-heading">
      <h2><Sparkles size={19} /> What&apos;s on your mind?</h2>
      <Button type="button" onClick={() => setEditing("new")}><Plus size={17} /> Add dish card</Button>
    </div>
    <p className="subtle">Super Admin only: upload transparent .png dish photos and names. Changes sync in real time to the home scroll strip.</p>
    {notice && <div role="status" className="toast">{notice}</div>}
    {(toggle.error || remove.error) && <Problem message={(toggle.error ?? remove.error)!.message} />}
    {editing && (
      <MindCardEditor
        item={editing === "new" ? undefined : editing}
        nextOrder={items.length + 1}
        close={() => setEditing(null)}
        saved={async msg => {
          setEditing(null);
          await refresh(msg);
        }}
      />
    )}
    {items.length === 0 ? (
      <Empty icon={<Sparkles />} title="No dish cards yet" body="Add your first dish card with a .png photo and name." />
    ) : (
      <div className="stack">
        {items.map(item => (
          <article className="surface mind-admin-row" key={item.id}>
            <div className="mind-admin-preview">
              <CravingCardView name={item.name} photoUrl={item.photo_url} photo={item.photo} minPrice={item.min_price} />
            </div>
            <div className="mind-admin-meta">
              <h3>{item.name}</h3>
              <p className="subtle">
                Order #{item.sort_order}
                {item.min_price != null && item.min_price > 0 ? ` · From ${rupees(item.min_price)}` : ""}
                {item.active ? " · Visible" : " · Hidden"}
              </p>
              <div className="secondary-actions">
                <Button type="button" variant="outline" onClick={() => setEditing(item)}><Pencil size={15} /> Edit</Button>
                <Button type="button" variant="outline" disabled={toggle.isPending} onClick={() => toggle.mutate(item)}>
                  {item.active ? <><EyeOff size={15} /> Hide</> : <><Eye size={15} /> Show</>}
                </Button>
                <Button type="button" variant="ghost" className="dish-remove" disabled={remove.isPending} onClick={() => remove.mutate(item)}>
                  <Trash2 size={15} /> Delete
                </Button>
              </div>
            </div>
          </article>
        ))}
      </div>
    )}
  </div>;
}

function MindCardEditor({
  item,
  nextOrder,
  close,
  saved,
}: {
  item?: Craving;
  nextOrder: number;
  close: () => void;
  saved: (message: string) => Promise<void>;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [priceRupees, setPriceRupees] = useState(item?.min_price != null ? String(Math.round(item.min_price / 100)) : "");
  const [sortOrder, setSortOrder] = useState(String(item?.sort_order ?? nextOrder));
  const [upload, setUpload] = useState<{ file: File; preview: string } | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (upload) return () => URL.revokeObjectURL(upload.preview);
  }, [upload]);

  const previewUrl = upload?.preview ?? (removePhoto ? null : item?.photo_url);
  const parsedPrice = priceRupees.trim() !== "" ? Math.round(Number(priceRupees) * 100) : null;

  const save = useMutation({
    mutationFn: async () => {
      const photo_base64 = upload?.file
        ? await readPngBase64(await optimizePng(upload.file))
        : removePhoto
          ? null
          : undefined;
      const body: Record<string, unknown> = {
        name: name.trim(),
        min_price: parsedPrice != null && Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : null,
        sort_order: Math.max(0, Number(sortOrder) || 0),
      };
      if (photo_base64 !== undefined) body.photo_base64 = photo_base64;
      if (item) return api<Craving>(`/admin/cravings/${item.id}`, "PATCH", body);
      return api<Craving>("/admin/cravings", "POST", body);
    },
    onSuccess: result => saved(`${result.name} ${item ? "updated" : "added"} in real time.`),
  });

  function choosePng(file?: File) {
    if (!file) return;
    const isPng = file.type === "image/png" || file.name.toLowerCase().endsWith(".png");
    if (!isPng) {
      setPhotoError("Please upload a .png photo (transparent background recommended).");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    if (file.size > maxMindBytes) {
      setPhotoError("Choose a PNG photo no larger than 5 MB.");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    setPhotoError("");
    setRemovePhoto(false);
    setUpload({ file, preview: URL.createObjectURL(file) });
  }

  return <form
    className="surface stack"
    onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      save.mutate();
    }}
  >
    <div className="section-heading">
      <h3>{item ? `Edit "${item.name}"` : "New What's on your mind card"}</h3>
      <button type="button" className="icon-link" aria-label="Close card editor" onClick={close}><X size={20} /></button>
    </div>
    <div className="mind-editor-grid">
      <div className="mind-editor-preview">
        <span className="eyebrow">LIVE CARD PREVIEW</span>
        <CravingCardView
          name={name.trim() || "Dish name"}
          photoUrl={previewUrl}
          photo={item?.photo ?? "pizza"}
          minPrice={parsedPrice}
        />
      </div>
      <div className="stack">
        <label className="form-field">
          Dish name
          <input
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="e.g. Pizzas, Burgers, Thali, Biryani"
            required
            maxLength={60}
          />
        </label>
        <div className="dish-fields">
          <label className="form-field">
            Starting price ₹ (optional)
            <input
              type="number"
              min={0}
              max={10000}
              value={priceRupees}
              onChange={e => setPriceRupees(e.target.value)}
              placeholder="e.g. 25"
            />
          </label>
          <label className="form-field">
            Order
            <input
              type="number"
              min={0}
              max={9999}
              value={sortOrder}
              onChange={e => setSortOrder(e.target.value)}
            />
          </label>
        </div>
        <label className="form-field dish-photo-field">
          Upload .png photo
          <input
            ref={fileInput}
            type="file"
            accept="image/png,.png"
            onChange={e => choosePng(e.target.files?.[0])}
          />
          <small>Transparent .png recommended (up to 5 MB).</small>
        </label>
        {previewUrl && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setUpload(null);
              setRemovePhoto(true);
              if (fileInput.current) fileInput.current.value = "";
            }}
          >
            <Camera size={15} /> Remove .png photo
          </Button>
        )}
        {photoError && <Problem message={photoError} />}
      </div>
    </div>
    {save.error && <Problem message={save.error.message} />}
    <div className="secondary-actions">
      <Button type="submit" disabled={save.isPending || !name.trim()}>{item ? "Save changes" : "Add dish card"}</Button>
      <Button type="button" variant="outline" onClick={close} disabled={save.isPending}>Cancel</Button>
    </div>
  </form>;
}
