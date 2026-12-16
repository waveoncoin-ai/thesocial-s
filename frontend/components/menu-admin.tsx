"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Camera, Pencil, Plus, Trash2, Utensils } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, api, rupees, type Dashboard, type Product, type Shop } from "@/lib/api";
import { photoFormats, usePhotoDraft } from "@/lib/photo-draft";
import { useCartClient } from "./cart-provider";
import { DishPhoto, EditorSheet, Empty, Problem } from "./shared";
import { Button } from "./ui/button";

type DishAction =
  | { kind: "add" }
  | { kind: "edit"; dish: Product }
  | { kind: "remove"; dish: Product };

export function MenuAdmin({ dashboard, initialShopId, onBack }: { dashboard: Dashboard; initialShopId?: string; onBack?: () => void }) {
  const [selectedShop, setSelectedShop] = useState(initialShopId || (dashboard.shops[0]?.id ?? ""));
  useEffect(() => {
    if (initialShopId) setSelectedShop(initialShopId);
  }, [initialShopId]);
  const shop = dashboard.shops.find(item => item.id === selectedShop) ?? dashboard.shops[0];
  if (!shop) return <Empty icon={<Utensils />} title="No shop assigned" body="Ask a Super Admin to assign your account to a shop." />;
  return <div className="stack">
    {onBack && <Button type="button" variant="outline" className="super-back-shops" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /> Back to shops</Button>}
    {dashboard.shops.length > 1 && <label className="form-field">Shop
      <select value={shop.id} onChange={event => setSelectedShop(event.target.value)}>
        {dashboard.shops.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>}
    <DishList key={shop.id} shop={shop} dishes={dashboard.products.filter(dish => dish.shop_id === shop.id)} />
  </div>;
}

function DishList({ shop, dishes }: { shop: Shop; dishes: Product[] }) {
  const cache = useQueryClient();
  const cartClient = useCartClient();
  const [action, setAction] = useState<DishAction | null>(null);
  const [notice, setNotice] = useState("");
  const categories = [...new Set(dishes.map(dish => dish.category))].sort();
  const title = useRef<HTMLHeadingElement>(null);

  async function refresh(message: string) {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["dashboard"] }),
      cache.invalidateQueries({ queryKey: ["directory"] }),
      cache.invalidateQueries({ queryKey: ["shop", shop.id] }),
      cache.invalidateQueries({ queryKey: ["search"] }),
      cartClient.invalidateQueries({ queryKey: ["cart"] }),
    ]);
    setNotice(message);
  }

  const availability = useMutation({
    mutationFn: (dish: Product) => api<Product>(`/admin/products/${dish.id}`, "PATCH", { available: !dish.available }),
    onSuccess: dish => refresh(`${dish.name} is ${dish.available ? "available" : "sold out"}.`),
  });

  async function saved(message: string, removed = false) {
    await refresh(message);
    setAction(null);
    if (removed) requestAnimationFrame(() => title.current?.focus());
  }

  return <section className="stack" aria-labelledby="dish-list-title">
    <div className="section-heading">
      <h2 ref={title} tabIndex={-1} id="dish-list-title">Menu dishes</h2>
      <Button type="button" onClick={() => setAction({ kind: "add" })} disabled={availability.isPending}><Plus size={17} /> Add dish</Button>
    </div>
    <div role="status" className={notice ? "toast" : "sr-only"}>{notice}</div>
    {availability.error && <Problem message={availability.error.message} />}
    {dishes.length === 0 && <Empty icon={<Utensils />} title="Your menu is empty" body="Add a dish to start building your menu." />}
    {dishes.map(dish => <article className="surface dish-admin-card" key={dish.id} aria-label={dish.name}>
      <div className="dish-admin-summary">
        {dish.photo_url ? <DishPhoto src={dish.photo_url} /> : <span className="dish-placeholder" aria-hidden="true"><Camera size={22} /></span>}
        <div className="dish-admin-copy">
          <p className="dish-admin-category">{dish.category}</p>
          <h3>{dish.name}</h3>
          <p className="dish-admin-description">{dish.description}</p>
        </div>
        <div className="dish-admin-price">
          <strong>{rupees(dish.price)}</strong>
          <span className={`status ${dish.available ? "ready" : "sold-out"}`}>{dish.available ? "Available" : "Sold out"}</span>
        </div>
      </div>
      <div className="dish-admin-actions">
        <Button type="button" variant="outline" disabled={availability.isPending} onClick={() => setAction({ kind: "edit", dish })}><Pencil size={15} /> Edit</Button>
        <Button type="button" variant="outline" disabled={availability.isPending} onClick={() => availability.mutate(dish)}>
          {dish.available ? "Mark sold out" : "Make available"}
        </Button>
        <Button type="button" variant="ghost" className="dish-remove" disabled={availability.isPending} onClick={() => setAction({ kind: "remove", dish })}><Trash2 size={15} /> Remove</Button>
      </div>
    </article>)}
    {action?.kind === "remove" && <RemoveDish dish={action.dish} close={() => setAction(null)} saved={message => saved(message, true)} />}
    {(action?.kind === "add" || action?.kind === "edit") && <DishEditor shop={shop} dish={action.kind === "edit" ? action.dish : undefined}
      categories={categories} close={() => setAction(null)} saved={saved} />}
  </section>;
}

function interruptedSave(error: unknown) {
  return error instanceof ApiError && [0, 502, 503, 504].includes(error.status);
}

function DishEditor({ shop, dish, categories, close, saved }: {
  shop: Shop; dish?: Product; categories: string[]; close: () => void; saved: (message: string) => Promise<void>;
}) {
  const image = usePhotoDraft(dish?.photo_url);
  const lastCreate = useRef<{ id: string; fields: string; photo?: File } | null>(null);

  const save = useMutation({
    networkMode: "always",
    retry: (failureCount, error) => !dish && failureCount === 0 && interruptedSave(error),
    retryDelay: 500,
    mutationFn: async (form: FormData) => {
      const fields = {
        name: String(form.get("name")).trim(),
        description: String(form.get("description")).trim(),
        category: String(form.get("category")).trim(),
        price: Math.round(Number(form.get("price")) * 100),
        vegetarian: form.has("vegetarian"),
        available: form.has("available"),
      };
      const photo = image.file;
      const body = { ...fields, photo_base64: await image.encode() };
      if (dish) return api<Product>(`/admin/products/${dish.id}`, "PATCH", body);

      const signature = JSON.stringify(fields);
      const previous = lastCreate.current;
      const id = previous && previous.fields === signature && previous.photo === photo
        ? previous.id
        : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
      lastCreate.current = { id, fields: signature, photo };
      return api<Product>(`/admin/shops/${shop.id}/products`, "POST", { ...body, request_id: id });
    },
    onSuccess: result => saved(`${result.name} ${dish ? "updated" : "added to your menu"}.`),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!save.isPending && !image.error) save.mutate(new FormData(event.currentTarget));
  }

  return <EditorSheet title={dish ? "Edit dish" : "Add dish"} pending={save.isPending} close={close}>
    <form onSubmit={submit}>
      <fieldset className="stack" disabled={save.isPending}>
        <label className="form-field">Dish name<input name="name" required maxLength={100} defaultValue={dish?.name} /></label>
        <label className="form-field">Description<textarea name="description" required rows={3} maxLength={600} defaultValue={dish?.description} /></label>
        <div className="dish-fields">
          <label className="form-field">Price (₹)<input name="price" required type="number" inputMode="decimal" min="0" max="10000" step="0.01" defaultValue={dish ? (dish.price / 100).toFixed(2) : ""} /></label>
          <label className="form-field">Category<input name="category" required maxLength={50} list="dish-categories" defaultValue={dish?.category} placeholder="e.g. Sides" /></label>
          <datalist id="dish-categories">{categories.map(category => <option key={category} value={category} />)}</datalist>
        </div>
        <div className="dish-photo-field">
          <label className="form-field">Dish photo
            <input ref={image.input} type="file" accept={photoFormats.join(",")} aria-describedby="dish-photo-formats"
              onChange={event => image.choose(event.target.files?.[0])} />
          </label>
          <small id="dish-photo-formats">Optional. JPEG, PNG or WebP up to 5 MB.</small>
          {image.preview && <div className="dish-photo-preview">
            <DishPhoto src={image.preview} alt="Dish photo preview" />
            <Button type="button" variant="outline" onClick={image.clear}>Remove photo</Button>
          </div>}
          {image.error && <Problem message={image.error} />}
        </div>
        <div className="dish-fields">
          <label className="dish-check"><input type="checkbox" name="vegetarian" defaultChecked={dish?.dietary.includes("Vegetarian")} /> Vegetarian</label>
          <label className="dish-check"><input type="checkbox" name="available" defaultChecked={dish?.available ?? true} /> Available</label>
        </div>
      </fieldset>
      {save.error && <Problem message={interruptedSave(save.error)
        ? "The server did not confirm your save. Your entries are still here. Try again."
        : save.error.message} />}
      <Button type="submit" className="wide" disabled={save.isPending || Boolean(image.error)}>
        {save.isPending ? "Saving…" : dish ? "Save changes" : "Add to menu"}
      </Button>
    </form>
  </EditorSheet>;
}

function RemoveDish({ dish, close, saved }: { dish: Product; close: () => void; saved: (message: string) => Promise<void> }) {
  const remove = useMutation({
    mutationFn: () => api(`/admin/products/${dish.id}`, "DELETE"),
    onSuccess: () => saved(`${dish.name} was removed from your menu.`),
  });
  return <EditorSheet title="Remove dish?" pending={remove.isPending} close={close}>
    <p>Remove <strong>{dish.name}</strong> from your menu? Customers will no longer be able to order it.</p>
    {remove.error && <Problem message={remove.error.message} />}
    <div className="dish-fields">
      <Button type="button" variant="outline" onClick={close} disabled={remove.isPending}>Cancel</Button>
      <Button type="button" className="dish-remove-confirm" onClick={() => remove.mutate()} disabled={remove.isPending}>
        {remove.isPending ? "Removing…" : "Remove dish"}
      </Button>
    </div>
  </EditorSheet>;
}
