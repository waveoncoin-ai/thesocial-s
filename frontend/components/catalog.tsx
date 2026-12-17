"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Sandwich, ChevronRight, CookingPot, CupSoda, IceCreamBowl, Layers3, Leaf, Pizza, Plus, Minus, Search as SearchIcon, Star, Store, Tag, Utensils, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, rupees, type Craving, type Line, type Menu, type Offer, type Product, type Search, type Shop, type Storefront } from "@/lib/api";
import { useAddItem, useCart, useDirectory, useShopMenu, useUpdateCartQuantity } from "@/lib/queries";
import { navigateStorefront } from "@/lib/storefront-navigation";
import { GlassSearch, type GlassSearchLayer } from "./liquid-glass/glass-search";
import { Empty, FoodPhoto, PageTitle, Pending, Problem, ShopPhoto } from "./shared";
import { Button } from "./ui/button";
import { PaletteGlassButton } from "./ui/palette-glass-button";

const categories = [
  { name: "All", icon: Layers3 }, { name: "Indian", icon: CookingPot },
  { name: "Pizza", icon: Pizza }, { name: "Chinese", icon: Utensils },
  { name: "Burgers", icon: Sandwich }, { name: "Chaat", icon: Leaf },
  { name: "Desserts", icon: IceCreamBowl }, { name: "Drinks", icon: CupSoda },
];

function searchUrl(query: string, category: string) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (category !== "All") params.set("category", category);
  return "/shops" + (params.size ? "?" + params.toString() : "");
}

function SectionHeading({ title, href, action }: { title: string; href?: string; action?: string }) {
  return <div className="section-heading"><h2>{title}</h2>
    {href && action && <Link href={href}>{action}<ChevronRight size={17} /></Link>}
  </div>;
}

function ShopCard({ shop }: { shop: Shop }) {
  return <Link href={`/shops/${shop.id}`} className="shop-card">
    <div className="shop-image"><ShopPhoto shop={shop} /><span className="stall">STAND {shop.stall}</span></div>
    <div className="shop-copy">
      <div><h3>{shop.name}</h3><p>{shop.cuisine}</p></div>
      {!shop.accepting && <span className="shop-availability">Closed</span>}
    </div>
  </Link>;
}

function OfferCard({ offer, shop }: { offer: Offer; shop?: Shop }) {
  return <Link href={`/shops/${offer.shop_id}?tab=Offers`} className="offer-card">
    <ShopPhoto shop={shop} />
    <div><span>{shop?.name ?? "Shop offer"}</span><h3>{offer.title}</h3><small>From {rupees(offer.minimum)} <ChevronRight size={14} /></small></div>
  </Link>;
}

const decorationMark: Record<string, string> = { diya: "🪔", garba: "✦", floral: "❋", confetti: "✺", kite: "◆" };

export function Hero({ data, preview = false }: { data: Storefront; preview?: boolean }) {
  const { branding, shops, theme } = data;
  return <section className="hero" aria-label="Welcome">
    <div className="hero-copy">
      <p className="hero-kicker"><span /> {shops.length} KITCHENS · ONE ORDER</p>
      <h1>{branding.headline}</h1><p>{branding.intro}</p>
      <PaletteGlassButton asChild tone="secondary" size="md" className="hero-button" icon={<ArrowRight size={17} aria-hidden="true" />}>
        {preview ? <span aria-hidden="true">Explore menus</span> : <Link href="/shops">Explore menus</Link>}
      </PaletteGlassButton>
    </div>
    <div className="hero-art" aria-hidden="true"><FoodPhoto food="pizza" /><span className="hero-orbit" /></div>
    {decorationMark[theme.decoration] && <span className="festival-decoration" aria-hidden="true">{decorationMark[theme.decoration]}</span>}
  </section>;
}

function StorefrontSearch({ data }: { data: Storefront }) {
  const router = useRouter();
  const layers = useMemo<GlassSearchLayer[]>(() => [
    {
      value: "dishes",
      label: "Dishes",
      icon: <Utensils />,
      search: async (query, signal) => {
        const params = new URLSearchParams({ q: query.trim() });
        const response = await fetch(`/api/v1/search?${params}`, { signal, credentials: "same-origin" });
        if (!response.ok) return [];
        const result = (await response.json()) as Search;
        return result.products.map(product => {
          const shop = data.shops.find(s => s.id === product.shop_id);
          return {
            value: `${product.shop_id}::${product.id}`,
            label: product.name,
            description: `${shop?.name ?? product.category} · ${rupees(product.price)}`,
            keywords: [product.category, product.description, shop?.name ?? ""],
          };
        });
      },
    },
    {
      value: "shops",
      label: data.branding.shop_label || "Shops",
      icon: <Store />,
      items: data.shops.map(shop => ({
        value: shop.id,
        label: shop.name,
        description: `${shop.cuisine} · Stand ${shop.stall}`,
        keywords: [shop.cuisine, shop.stall, shop.description],
      })),
    },
    {
      value: "cuisines",
      label: "Cuisines",
      icon: <Layers3 />,
      items: categories
        .filter(c => c.name !== "All")
        .map(c => {
          const Icon = c.icon;
          return { value: c.name, label: c.name, icon: <Icon /> };
        }),
    },
    ...(data.offers.length > 0
      ? [{
          value: "offers",
          label: "Deals",
          icon: <Tag />,
          items: data.offers.map(offer => {
            const shop = data.shops.find(s => s.id === offer.shop_id);
            return {
              value: `${offer.shop_id}::${offer.id}`,
              label: offer.title,
              description: `${shop?.name ?? "Kitchen deal"} · From ${rupees(offer.minimum)}`,
              keywords: [shop?.name ?? "", offer.description],
            };
          }),
        }]
      : []),
  ], [data.shops, data.offers, data.branding.shop_label]);

  return (
    <GlassSearch
      label="Search dishes, cuisines or shops"
      placeholder="Search dishes, cuisines or shops"
      className="store-glass-search w-full"
      layers={layers}
      onAction={(item, layer) => {
        if (layer.value === "dishes") {
          const [shopId] = item.value.split("::");
          router.push(`/shops/${shopId}?q=${encodeURIComponent(item.label)}`);
        } else if (layer.value === "shops") {
          router.push(`/shops/${item.value}`);
        } else if (layer.value === "cuisines") {
          router.push(searchUrl("", item.value));
        } else if (layer.value === "offers") {
          const [shopId] = item.value.split("::");
          router.push(`/shops/${shopId}?tab=Offers`);
        }
      }}
    />
  );
}

export function CravingCardView({
  name,
  photoUrl,
  photo = "pizza",
  minPrice,
  selected = false,
}: {
  name: string;
  photoUrl?: string | null;
  photo?: string;
  minPrice?: number | null;
  selected?: boolean;
}) {
  return (
    <span className={`mind-card ${selected ? "selected" : ""}`}>
      <span className="mind-title">{name}</span>
      <span className="mind-media">
        {photoUrl ? (
          <img className="mind-photo" src={photoUrl} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className="mind-plate" aria-hidden="true">
            <FoodPhoto food={photo} className="mind-photo-fallback" />
          </span>
        )}
      </span>
      {minPrice != null && minPrice > 0 && <span className="mind-price">FROM {rupees(minPrice)}</span>}
    </span>
  );
}

function MindStrip({ cravings, current = "All" }: { cravings: Craving[]; current?: string }) {
  return (
    <section className="mind-section" aria-labelledby="mind-heading">
      <h2 id="mind-heading" className="mind-heading">What&apos;s on your mind?</h2>
      <div className="mind-rail" role="list">
        <Link href="/shops" role="listitem" className="mind-link" aria-current={current === "All" ? "true" : undefined}>
          <CravingCardView name="All" photo="chaat" selected={current === "All"} />
        </Link>
        {cravings.map(item => (
          <Link
            key={item.id}
            href={searchUrl(item.name, "All")}
            role="listitem"
            className="mind-link"
            aria-current={current === item.name ? "true" : undefined}
          >
            <CravingCardView
              name={item.name}
              photoUrl={item.photo_url}
              photo={item.photo}
              minPrice={item.min_price}
              selected={current === item.name}
            />
          </Link>
        ))}
      </div>
    </section>
  );
}

const defaultCravings: Craving[] = [
  { id: "craving-pizzas", name: "Pizzas", min_price: 23900, sort_order: 1, photo: "pizza", photo_url: null, active: true },
  { id: "craving-burgers", name: "Burgers", min_price: 14900, sort_order: 2, photo: "burger", photo_url: null, active: true },
  { id: "craving-chaat", name: "Chaat", min_price: 7900, sort_order: 3, photo: "chaat", photo_url: null, active: true },
  { id: "craving-indian", name: "Thali", min_price: 16900, sort_order: 4, photo: "curry", photo_url: null, active: true },
  { id: "craving-noodles", name: "Noodles", min_price: 15900, sort_order: 5, photo: "noodles", photo_url: null, active: true },
  { id: "craving-desserts", name: "Desserts", min_price: 8900, sort_order: 6, photo: "dessert", photo_url: null, active: true },
];

export function Home({ data }: { data: Storefront }) {
  return <div className="store-home">
    <StorefrontSearch data={data} />
    <Hero data={data} />
    <MindStrip cravings={data.cravings ?? defaultCravings} />
    {data.offers.length > 0 && <section className="store-section">
      <SectionHeading title="Deals worth a bite" href="/offers" action="All offers" />
      <div className="offer-rail">{data.offers.map(offer => <OfferCard key={offer.id} offer={offer} shop={data.shops.find(s => s.id === offer.shop_id)} />)}</div>
    </section>}
    <section className="store-section">
      <SectionHeading title="Meet the kitchens" href="/shops" action="All shops" />
      {data.shops.length ? <div className="shop-grid">{data.shops.map(s => <ShopCard key={s.id} shop={s} />)}</div>
        : <Empty title="Menus are on the way" body="Check back when the food court opens." icon={<Utensils />} />}
    </section>
  </div>;
}

function DishQuantity({ product, shop, lines, className, add, adjust }: {
  product: Product; shop: Shop; lines: Line[]; className: string;
  add: () => void; adjust: (shop: Shop, line: Line, delta: 1 | -1) => void;
}) {
  const quantity = lines.reduce((total, line) => total + line.quantity, 0);
  const canAdd = product.available && shop.accepting;
  const latest = lines.at(-1);
  if (!quantity || !latest) return <PaletteGlassButton lightweight type="button" size="sm"
    className={className} aria-label={`Add ${product.name}`} disabled={!canAdd} onClick={add}>
    <Plus size={18} strokeWidth={2.7} aria-hidden="true" />
  </PaletteGlassButton>;
  const variant = [...latest.options.map(option => option.name), latest.note].filter(Boolean).join(", ");
  return <div className={`dish-quantity ${className}-quantity`} role="group" aria-label={`Quantity for ${product.name}`}>
    <button type="button" aria-label={`Decrease ${product.name} quantity`} title={variant ? `Remove one: ${variant}` : undefined}
      onClick={() => adjust(shop, latest, -1)}><Minus size={16} strokeWidth={2.4} aria-hidden="true" /></button>
    <span aria-live="polite" aria-atomic="true">{quantity}</span>
    <button type="button" aria-label={`Increase ${product.name} quantity`} title={variant ? `Add one: ${variant}` : undefined}
      disabled={!canAdd || (latest.available && latest.quantity >= 20)}
      onClick={() => latest.available ? adjust(shop, latest, 1) : add()}><Plus size={16} strokeWidth={2.4} aria-hidden="true" /></button>
  </div>;
}

export function ShopDirectory({ data }: { data: Storefront }) {
  const params = useSearchParams();
  const query = params.get("q") ?? "";
  const category = params.get("category") ?? "All";
  const hasFilters = Boolean(query || category !== "All");
  const directory = useDirectory();
  const search = useQuery({
    queryKey: ["search", query, category],
    queryFn: ({ signal }) => api<Search>(`/search?${new URLSearchParams({ q: query, category: category === "All" ? "" : category })}`, "GET", undefined, signal),
    enabled: hasFilters,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  const instantFilteredShops = useMemo(() => {
    if (!hasFilters || !directory.data) return undefined;
    const catLower = category === "All" ? "" : category.toLocaleLowerCase();
    const needle = query.trim().toLocaleLowerCase();
    return directory.data.shops.filter(shop => {
      if (catLower && shop.cuisine.toLocaleLowerCase() !== catLower) return false;
      const items = directory.data.menus[shop.id]?.products ?? [];
      const matchingItems = items.filter(product => {
        if (!needle) return true;
        return `${product.name} ${product.description} ${product.category} ${shop.name} ${shop.cuisine}`.toLocaleLowerCase().includes(needle);
      });
      if (!needle) return true;
      return `${shop.name} ${shop.cuisine}`.toLocaleLowerCase().includes(needle) || matchingItems.length > 0;
    });
  }, [hasFilters, directory.data, category, query]);
  const shops = hasFilters
    ? (instantFilteredShops ?? search.data?.shops ?? [])
    : (directory.data?.shops ?? data.shops);
  const filterSummary = [
    category !== "All" ? `Cuisine: ${category}` : null,
    query ? `Search: “${query}”` : null,
  ].filter(Boolean).join(" · ");
  const cart = useCart();
  const add = useAddItem();
  const adjust = useUpdateCartQuantity();
  const [inspecting, setInspecting] = useState<{ product: Product; shop: Shop; showNote?: boolean } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const inspectedMenu = inspecting ? directory.data?.menus[inspecting.shop.id] : undefined;
  const inspectedProduct = inspectedMenu?.products.find(product => product.id === inspecting?.product.id);

  function addProduct(shop: Shop, product: Product, options: string[] = [], note = "") {
    setInspecting(current => current?.product.id === product.id ? null : current);
    setAnnouncement(`${product.name} added to your cart.`);
    add.mutate({ shop, product, options, note });
  }

  return <>
    <PageTitle title={query ? `Results for “${query}”` : "Explore the kitchens"} eyebrow={data.branding.name} />
    <StorefrontSearch data={data} />
    {hasFilters && (
      <div className="kitchen-filter-bar">
        <span>{filterSummary}</span>
        <Link href="/shops" className="text-button">Clear filters</Link>
      </div>
    )}
    <div aria-live="polite" className="sr-only">{announcement}</div>
    {search.isFetching && !shops.length && <Pending label="Searching menus…" />}
    {search.error && <Problem message={search.error.message} retry={() => search.refetch()} />}
    {(!search.isFetching || shops.length > 0) && !search.error && (shops.length
      ? <section className="kitchen-list" aria-label="Kitchens">
          {shops.map(shop => {
            const menu = directory.data?.menus[shop.id];
            const products = menu?.products ?? [];
            const needle = query.trim().toLocaleLowerCase();
            const ordered = needle
              ? [...products].sort((a, b) => {
                  const am = `${a.name} ${a.description} ${a.category}`.toLocaleLowerCase().includes(needle) ? 1 : 0;
                  const bm = `${b.name} ${b.description} ${b.category}`.toLocaleLowerCase().includes(needle) ? 1 : 0;
                  return bm - am;
                })
              : products;
            return (
              <article className="kitchen-card" key={shop.id}>
                <div className="kitchen-head">
                  <div className="kitchen-head-copy">
                    <h2><Link href={`/shops/${shop.id}`}>{shop.name}</Link></h2>
                    <p className="kitchen-meta">
                      <span className="kitchen-star" aria-hidden="true"><Star size={11} fill="currentColor" /></span>
                      <span>Stand {shop.stall} · {shop.cuisine}{!shop.accepting && " · Closed"}</span>
                    </p>
                  </div>
                  <PaletteGlassButton asChild size="sm" className="kitchen-view-link"
                    icon={<ChevronRight size={15} aria-hidden="true" />}>
                    <Link href={`/shops/${shop.id}`}>Menu</Link>
                  </PaletteGlassButton>
                </div>
                <div className="kitchen-rec-label">
                  <span>RECOMMENDED IN THIS MENU</span>
                  <i aria-hidden="true" />
                </div>
                {directory.isPending ? (
                  <div className="kitchen-dish-skeleton" aria-label={`Loading ${shop.name} menu`}><span /><span /><span /></div>
                ) : ordered.length ? (
                  <div className="kitchen-dish-rail">
                    {ordered.map(product => {
                      return (
                        <div className="kitchen-dish-card" key={product.id}>
                          <div className="kitchen-dish-media">
                            <button
                              type="button"
                              className="kitchen-dish-img-link"
                              aria-label={`View ${product.name}`}
                              onClick={() => setInspecting({ product, shop })}
                            >
                              {product.photo_url ? (
                                <img src={product.photo_url} alt={product.name} loading="lazy" decoding="async" />
                              ) : (
                                <FoodPhoto food={shop.photo} className="kitchen-dish-fallback" />
                              )}
                            </button>
                            <DishQuantity product={product} shop={shop} className="kitchen-dish-add"
                              lines={cart.preview?.groups.find(group => group.shop.id === shop.id)?.items.filter(line => line.product_id === product.id) ?? []}
                              add={() => product.options.length ? setInspecting({ product, shop }) : addProduct(shop, product)} adjust={adjust.mutate} />
                          </div>
                          <div className="kitchen-dish-title-row">
                            <span className="diet-mark veg" title="Vegetarian" aria-hidden="true">
                              <i />
                            </span>
                            <button
                              type="button"
                              className="kitchen-dish-name kitchen-dish-name-btn"
                              onClick={() => setInspecting({ product, shop })}
                            >
                              {product.name}
                            </button>
                          </div>
                          <div className="kitchen-dish-price-row">
                            <span className="kitchen-price-normal">{rupees(product.price)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="subtle">Menu items are being updated. <Link href={`/shops/${shop.id}`} className="text-button">Open shop</Link></p>
                )}
              </article>
            );
          })}
        </section>
      : <Empty icon={<SearchIcon />} title="No matches" body="Try a different dish, cuisine or shop name." href="/shops" action="Clear filters" />)}
    {inspecting && inspectedMenu && inspectedProduct && (
      <FoodDetailSheet
        product={inspectedProduct}
        shopPhoto={inspectedMenu.shop.photo}
        canOrder={inspectedMenu.shop.accepting && inspectedProduct.available}
        initialShowNote={inspecting.showNote}
        pending={false}
        close={() => setInspecting(null)}
        submit={(product, options, note) => addProduct(inspectedMenu.shop, product, options, note)}
      />
    )}
  </>;
}

export function Offers({ data }: { data: Storefront }) {
  return <>
    <PageTitle title="Offers" eyebrow="FIND A DEAL" />
    {data.offers.length ? <div className="offer-grid">{data.offers.map(offer => <OfferCard key={offer.id} offer={offer} shop={data.shops.find(s => s.id === offer.shop_id)} />)}</div>
      : <Empty icon={<Tag />} title="No active offers" body="Explore the menus for something you’ll love." href="/shops" action="Browse shops" />}
  </>;
}

function ShopGlassSearch({
  products,
  groups,
  onQueryChange,
  onCategoryChange,
  onSelectProduct,
}: {
  products: Product[];
  groups: string[];
  onQueryChange: (query: string) => void;
  onCategoryChange: (category: string) => void;
  onSelectProduct: (product: Product) => void;
}) {
  const layers = useMemo<GlassSearchLayer[]>(() => {
    const bucket = groups.length ? groups : ["Menu"];
    return bucket.map(group => ({
      value: group,
      label: group,
      icon: <Utensils />,
      items: products
        .filter(product => !groups.length || product.category === group)
        .map(product => ({
          value: product.id,
          label: product.name,
          description: `${rupees(product.price)}${product.available ? "" : " · Sold out"}`,
          keywords: [product.description, product.category, ...product.dietary],
        })),
    }));
  }, [products, groups]);

  return (
    <GlassSearch
      label="Find a dish on this menu"
      placeholder="Find a dish on this menu"
      className="store-glass-search w-full"
      layers={layers}
      onQueryChange={onQueryChange}
      onLayerChange={layer => onCategoryChange(layer ?? "All")}
      onAction={item => {
        const product = products.find(p => p.id === item.value);
        if (product) onSelectProduct(product);
      }}
    />
  );
}

export function ShopMenu({ id }: { id: string }) {
  const params = useSearchParams();
  const requested = params.get("tab");
  const [tab, setTab] = useState(requested === "Offers" || requested === "About" ? requested : "Menu");
  const [category, setCategory] = useState("All");
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [inspecting, setInspecting] = useState<{ product: Product; showNote?: boolean } | null>(null);
  const [message, setMessage] = useState("");
  const menu = useShopMenu(id);
  const cart = useCart();
  const add = useAddItem();
  const adjust = useUpdateCartQuantity();

  if (menu.isPending) return <Pending label="Loading the menu…" />;
  if (menu.error) return <Problem message={menu.error.message} retry={() => menu.refetch()} />;
  const { shop, products, offers } = menu.data;
  const shopCart = cart.preview?.groups.find(group => group.shop.id === shop.id);
  const shopCartHref = `/cart?shop=${encodeURIComponent(shop.id)}`;
  const groups = [...new Set(products.map(product => product.category))];
  const activeCategory = groups.includes(category) ? category : "All";
  const inspectedProduct = products.find(product => product.id === inspecting?.product.id);
  const filtered = products.filter(product =>
    (activeCategory === "All" || product.category === activeCategory)
    && `${product.name} ${product.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const tables = ["Menu", "Offers", "About"];
  function addProduct(product: Product, options: string[] = [], note = "") {
    setInspecting(current => current?.product.id === product.id ? null : current);
    setMessage(`${product.name} added to your cart.`);
    add.mutate({ shop, product, options, note });
  }
  return <>
    <Link href="/shops" className="button button-ghost shop-back"><ArrowLeft size={18} /> All shops</Link>
    <section className="menu-hero">
      <ShopPhoto shop={shop} />
      <div><p className="eyebrow">{shop.cuisine} · STAND {shop.stall}</p><h1>{shop.name}</h1>
      {!shop.accepting && <p>Currently closed</p>}</div>
    </section>
    <div className="tab-row" aria-label="Shop sections">{tables.map(name => <button key={name} type="button"
      className={tab === name ? "tab active" : "tab"} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div>
    <div aria-live="polite" className="sr-only">{message}</div>
    {tab === "Offers" && <div className="stack">
      {offers.length ? offers.map(offer => <article className="surface details" key={offer.id}><Tag size={21} aria-hidden="true" /><div>
        <h2>{offer.title}</h2>
        {offer.description && <p>{offer.description}</p>}
        <p><strong>{offer.percent}% off</strong>{offer.minimum > 0 && ` on orders from ${rupees(offer.minimum)}`}</p>
      </div></article>)
        : <Empty icon={<Tag />} title="No active offers" body="The full menu is available in the Menu tab." />}
    </div>}
    {tab === "About" && <article className="surface details"><Utensils size={21} aria-hidden="true" /><div><h2>About this kitchen</h2><p className="kitchen-about">{shop.description || shop.cuisine}</p><p>Collect your order at stand {shop.stall}.</p></div></article>}
    {tab === "Menu" && <>
      <ShopGlassSearch
        products={products}
        groups={groups}
        onQueryChange={setQuery}
        onCategoryChange={setCategory}
        onSelectProduct={product => {
          document.getElementById(`dish-${product.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
          setInspecting({ product });
        }}
      />
      <div className="chip-rail" aria-label="Menu categories">{["All", ...groups].map(name => <button key={name} type="button" aria-pressed={activeCategory === name} className={activeCategory === name ? "chip active" : "chip"} onClick={() => setCategory(name)}>{name}</button>)}</div>
      {groups.map(group => {
        const items = filtered.filter(product => product.category === group);
        return items.length > 0 && <section key={group} className="menu-group"><SectionHeading title={group} />
          <div className="menu-grid-2">{items.map(product => {
            const canAdd = product.available && shop.accepting;
            return (
              <article className="menu-card-2" id={`dish-${product.id}`} key={product.id}>
                <div className="menu-card-media">
                  <button
                    type="button"
                    className="menu-card-open"
                    aria-label={`View ${product.name}`}
                    onClick={() => setInspecting({ product })}
                  >
                    {product.photo_url ? (
                      <img src={product.photo_url} alt={product.name} loading="lazy" decoding="async" />
                    ) : (
                      <FoodPhoto food={shop.photo} className="menu-card-fallback" />
                    )}
                  </button>
                  {!canAdd && <span className="menu-card-unavail">{shop.accepting ? "Sold out" : "Closed"}</span>}
                  <DishQuantity product={product} shop={shop} className="menu-card-add"
                    lines={shopCart?.items.filter(line => line.product_id === product.id) ?? []}
                    add={() => product.options.length ? setInspecting({ product }) : addProduct(product)} adjust={adjust.mutate} />
                </div>
                <div className="kitchen-dish-title-row">
                  <span className="diet-mark veg" title="Vegetarian" aria-hidden="true">
                    <i />
                  </span>
                  <button
                    type="button"
                    className="kitchen-dish-name kitchen-dish-name-btn"
                    onClick={() => setInspecting({ product })}
                  >
                    {product.name}
                  </button>
                </div>
                <div className="menu-card-footer">
                  <strong className="kitchen-price-normal">{rupees(product.price)}</strong>
                  {!product.options.length && canAdd && (
                    <button type="button" className="menu-card-note" onClick={() => setInspecting({ product, showNote: true })}>Add a note</button>
                  )}
                </div>
              </article>
            );
          })}</div>
        </section>;
      })}
      {!filtered.length && <Empty icon={<SearchIcon />} title="No dishes found" body="Try a different search or menu category." />}
    </>}
    {shopCart && <PaletteGlassButton asChild className="cart-float">
      <Link href={shopCartHref} prefetch={false} onNavigate={event => navigateStorefront(event, shopCartHref)}>
        <span>{shopCart.count} {shopCart.count === 1 ? "item" : "items"} · {rupees(shopCart.total)}</span>
        <span>View cart <ArrowRight size={17} aria-hidden="true" /></span>
      </Link>
    </PaletteGlassButton>}
    {inspecting && inspectedProduct && (
      <FoodDetailSheet
        product={inspectedProduct}
        shopPhoto={shop.photo}
        canOrder={shop.accepting && inspectedProduct.available}
        initialShowNote={inspecting.showNote}
        pending={false}
        close={() => setInspecting(null)}
        submit={addProduct}
      />
    )}
  </>;
}

function FoodDetailSheet({
  product,
  shopPhoto,
  canOrder,
  initialShowNote = false,
  pending,
  close,
  submit,
}: {
  product: Product;
  shopPhoto: string;
  canOrder: boolean;
  initialShowNote?: boolean;
  pending: boolean;
  close: () => void;
  submit: (p: Product, options: string[], note: string) => void;
}) {
  const box = useRef<HTMLDialogElement>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(initialShowNote);
  useEffect(() => {
    const el = box.current;
    if (el && !el.open) el.showModal();
  }, []);
  const totalPrice = product.price + product.options.filter(o => checked.includes(o.id)).reduce((acc, o) => acc + o.price, 0);

  return (
    <dialog
      ref={box}
      className="food-sheet-dialog"
      aria-labelledby="customize-title"
      onCancel={close}
      onClick={event => {
        if (event.target === box.current) close();
      }}
    >
      <div className="food-sheet-wrap">
        <button type="button" className="food-sheet-close" onClick={close} aria-label="Close item options">
          <X size={20} strokeWidth={2.4} />
        </button>
        <div className="food-sheet-card">
          <div className="food-sheet-hero">
            {product.photo_url ? (
              <img src={product.photo_url} alt={product.name} />
            ) : (
              <FoodPhoto food={shopPhoto} className="food-sheet-fallback" />
            )}
          </div>
          <form
            className="food-sheet-body"
            onSubmit={event => {
              event.preventDefault();
              void submit(product, checked.filter(id => product.options.some(option => option.id === id)), note);
            }}
          >
            <div className="food-sheet-header">
              <div className="food-sheet-info">
                <span className="diet-mark veg" title="Vegetarian" aria-hidden="true">
                  <i />
                </span>
                <h2 id="customize-title">{product.name}</h2>
                <strong className="food-sheet-price">{rupees(totalPrice)}</strong>
              </div>
              <div className="food-sheet-cta">
                <PaletteGlassButton type="submit" className="food-sheet-add" disabled={pending || !canOrder}>
                  {pending ? "Adding…" : canOrder ? "ADD" : "UNAVAILABLE"}
                </PaletteGlassButton>
                {product.options.length > 0 && <span className="food-sheet-custom">Customisable</span>}
              </div>
            </div>
            {product.description && <p className="food-sheet-desc">{product.description}</p>}
            {product.options.length > 0 && (
              <div className="food-sheet-options">
                {product.options.map(option => (
                  <label className="checkbox-row" key={option.id}>
                    <input
                      type="checkbox"
                      value={option.id}
                      checked={checked.includes(option.id)}
                      onChange={event =>
                        setChecked(values =>
                          event.target.checked ? [...values, option.id] : values.filter(v => v !== option.id),
                        )
                      }
                    />
                    <span>{option.name}</span>
                    <strong>+{rupees(option.price)}</strong>
                  </label>
                ))}
              </div>
            )}
            {showNote ? (
              <label className="form-field">
                Special instructions
                <textarea rows={2} value={note} maxLength={200} onChange={event => setNote(event.target.value)} placeholder="Optional" />
              </label>
            ) : (
              canOrder && (
                <button type="button" className="menu-card-note food-sheet-note-btn" onClick={() => setShowNote(true)}>
                  Add cooking instructions
                </button>
              )
            )}
          </form>
        </div>
      </div>
    </dialog>
  );
}
