"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Check, Ellipsis, Palette, Smartphone } from "lucide-react";
import { useId, useState } from "react";
import { api, type Storefront, type Theme, type ThemeAdmin } from "@/lib/api";
import { festivalWallpapers, isFestivalWallpaper, themeWallpaper, wallpaperPath } from "@/lib/festival-wallpapers";
import { storefrontNavigation } from "@/lib/storefront-navigation";
import { Hero } from "./catalog";
import { Pending, Problem, screenTheme, ShopPhoto } from "./shared";
import { Button } from "./ui/button";
import { PaletteGlassButton } from "./ui/palette-glass-button";

const colourFields = {
  primary: "Primary buttons", secondary: "Highlights", accent: "Accents",
  background: "Page background", foreground: "Text", card: "Cards",
  header: "Hero background", border: "Borders",
} as const;
const colours = Object.keys(colourFields) as Array<keyof typeof colourFields>;
const decorationOptions = { "": "None", diya: "Diya", garba: "Garba", floral: "Flowers", confetti: "Confetti", kite: "Kite" };
const festivals = {
  christmas: "Evergreen, cranberry and vanilla",
  diwali: "Crimson, saffron and gold",
  navratri: "Teal, coral and festival yellow",
  "durga-puja": "Crimson and gold",
  holi: "Pink, turmeric and orange",
  uttarayan: "Sky blue and orange",
  "ganesh-chaturthi": "Marigold, vermilion and olive",
  janmashtami: "Peacock blue and teal",
  "raksha-bandhan": "Teal, coral and marigold",
  onam: "Banana leaf and gold",
  pongal: "Terracotta and harvest gold",
  eid: "Plum, warm gold and ivory",
};
type Collection = "festivals" | "saved" | "everyday";
type Draft = { name: string; decoration: string; tokens: Theme["tokens"] };
const hex = /^#[0-9a-f]{6}$/i;

function draftFrom(theme: Theme): Draft {
  const keys = [...colours, "radius", "font"];
  const tokens = Object.fromEntries(keys.map(key => [key, theme.tokens[key]]));
  if (theme.tokens.wallpaper !== undefined) tokens.wallpaper = theme.tokens.wallpaper;
  return { name: theme.name, decoration: theme.decoration, tokens };
}

function luminance(colour: string) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
    const channel = parseInt(colour.slice(index * 2 + 1, index * 2 + 3), 16) / 255;
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return sum + weight * linear;
  }, 0);
}

function contrast(first: string, second: string) {
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function previewTheme(source: Theme, draft: Draft): Theme {
  const tokens = { ...draft.tokens };
  for (const key of colours) {
    if (!hex.test(String(tokens[key]))) tokens[key] = source.tokens[key];
  }
  if (!Number.isInteger(tokens.radius) || Number(tokens.radius) < 4 || Number(tokens.radius) > 30) {
    tokens.radius = source.tokens.radius;
  }
  for (const key of ["primary", "secondary", "header"]) {
    const colour = String(tokens[key]);
    tokens[`${key}-foreground`] = contrast(colour, "#000000") >= contrast(colour, "#FFFFFF") ? "#000000" : "#FFFFFF";
  }
  return { ...source, ...draft, tokens };
}

function Swatches({ theme }: { theme: Theme }) {
  return <span className="swatches" aria-hidden="true">
    {(["header", "primary", "secondary", "accent", "background"] as const).map(key =>
      <i key={key} style={{ background: String(theme.tokens[key]) }} />)}
  </span>;
}

function PhonePreview({ storefront, theme, themed }: { storefront: Storefront; theme: Theme; themed: boolean }) {
  const shop = storefront.shops[0];
  return <section className="surface theme-preview stack" aria-label="Phone preview">
    <h3><Smartphone size={17} aria-hidden="true" /> Phone preview</h3>
    <div className="phone-preview" style={screenTheme(theme)} data-glass-palette="" data-font={theme.tokens.font}
      data-theme-colours={themed ? "" : undefined}
      data-festival-wallpaper={themeWallpaper(theme) ?? undefined}>
      <div className="palette-preview-top festival-header">
        <img src="/the-socials-logo.png" width={27} height={27} alt="" />
        <strong>{storefront.branding.name}</strong>
        <Ellipsis className="palette-preview-account" size={17} aria-hidden="true" />
      </div>
      <Hero data={{ ...storefront, theme }} preview />
      <div className="palette-preview-shop surface">
        {shop && <ShopPhoto shop={shop} />}
        <div><strong>{shop?.name ?? "Your kitchens"}</strong>
          {shop && <p>{shop.cuisine}</p>}</div>
        <PaletteGlassButton asChild size="sm" className="palette-preview-menu">
          <span aria-hidden="true">Menu</span>
        </PaletteGlassButton>
      </div>
      <div className="bottom-glass-nav palette-preview-nav" aria-hidden="true">
        {storefrontNavigation.map(({ title, href, icon: Icon }) => <span key={href}
          className={`bottom-glass-item${href === "/" ? " is-active" : ""}`}>
          <Icon size={14} />
          <span>{title}</span>
        </span>)}
      </div>
    </div>
  </section>;
}

const indiaTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
});

export function Appearance({ storefront }: { storefront: Storefront }) {
  const client = useQueryClient();
  const titleId = useId();
  const list = useQuery({ queryKey: ["themes"], queryFn: () => api<ThemeAdmin>("/admin/themes"), refetchInterval: 15000 });
  const [selected, setSelected] = useState(storefront.theme);
  const [draft, setDraft] = useState(() => draftFrom(storefront.theme));
  const [collection, setCollection] = useState<Collection>("festivals");
  const [notice, setNotice] = useState("");
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState("");
  const preview = previewTheme(selected, draft);
  const wallpaper = themeWallpaper(preview);
  const palettes = list.data?.themes ?? [];
  const festivalThemes = palettes.filter(theme => theme.preset && Object.hasOwn(festivals, theme.id));
  const savedThemes = palettes.filter(theme => !theme.preset);
  const everydayThemes = palettes.filter(theme => theme.preset && !Object.hasOwn(festivals, theme.id));
  const visibleThemes = collection === "festivals" ? festivalThemes : collection === "saved" ? savedThemes : everydayThemes;
  const collections: Array<{ id: Collection; label: string }> = [
    { id: "festivals", label: "Festivals" }, { id: "saved", label: "Saved palettes" }, { id: "everyday", label: "Everyday & more" },
  ];
  const live = palettes.find(theme => theme.id === list.data?.active_id) ?? storefront.theme;
  const scheduleIsLive = Boolean(list.data && list.data.active_id !== list.data.published_id);
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftFrom(selected));
  const validColours = colours.every(key => hex.test(String(draft.tokens[key])));
  const lowContrast = (["background", "card"] as const).filter(key =>
    hex.test(String(draft.tokens.foreground)) && hex.test(String(draft.tokens[key])) &&
    contrast(String(draft.tokens.foreground), String(draft.tokens[key])) < 4.5);
  const canSchedule = !dirty && (selected.state === "published" || list.data?.schedule_drafts);

  function choose(theme: Theme) {
    setSelected(theme);
    setDraft(draftFrom(theme));
  }

  function changeToken(key: string, value: string | number) {
    setDraft(current => ({ ...current, tokens: { ...current.tokens, [key]: value } }));
  }

  async function refresh() {
    await Promise.all([client.invalidateQueries({ queryKey: ["themes"] }), client.invalidateQueries({ queryKey: ["storefront"] })]);
  }

  const save = useMutation({
    mutationFn: () => api<Theme>("/admin/themes", "POST", {
      ...draft, name: selected.preset && draft.name.trim() === selected.name ? `${selected.name} custom` : draft.name.trim(),
      tokens: list.data?.wallpaper_palettes ? { ...draft.tokens, wallpaper: wallpaper ?? "" } : draft.tokens,
      parent_id: selected.id,
    }),
    onSuccess: async theme => {
      choose(theme);
      setCollection("saved");
      setNotice("Palette saved as a draft.");
      await refresh();
    },
  });
  const publish = useMutation({
    mutationFn: ({ theme, action }: { theme: Theme; action: "publish" | "restore" }) => api<Theme>(`/admin/themes/${theme.id}/${action}`, "POST"),
    onSuccess: async theme => {
      choose(theme);
      setNotice(scheduleIsLive ? `${theme.name} will take over when the current schedule ends.` : `${theme.name} is now the base theme.`);
      await refresh();
    },
  });
  const schedule = useMutation({
    mutationFn: (form: FormData) => {
      const start = String(form.get("start") ?? "");
      const end = String(form.get("end") ?? "");
      if (!start || !end || start >= end) throw new Error("Choose an end time after the start time.");
      return api("/admin/theme-schedules", "POST", {
        theme_id: selected.id, starts_at: `${start}:00+05:30`, ends_at: `${end}:00+05:30`,
      });
    },
    onSuccess: async () => { setNotice("Palette schedule saved."); await refresh(); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/admin/theme-schedules/${id}`, "DELETE"),
    onSuccess: async () => { setNotice("Palette schedule removed."); await refresh(); },
  });
  const busy = save.isPending || publish.isPending || schedule.isPending || remove.isPending;

  function importPalette() {
    try {
      const value = JSON.parse(importText) as Draft;
      if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 60 ||
          !value.tokens || colours.some(key => !hex.test(String(value.tokens[key]))) ||
          !Number.isInteger(value.tokens.radius) || Number(value.tokens.radius) < 4 || Number(value.tokens.radius) > 30 ||
          !["sans", "serif"].includes(String(value.tokens.font)) ||
          !Object.hasOwn(decorationOptions, value.decoration ?? "") ||
          (value.tokens.wallpaper !== undefined && value.tokens.wallpaper !== "" && !isFestivalWallpaper(value.tokens.wallpaper))) {
        throw new Error("Invalid palette");
      }
      if (value.tokens.wallpaper !== undefined && !list.data?.wallpaper_palettes) {
        setImportError("Restart the backend to import a palette with a wallpaper setting.");
        return;
      }
      setDraft(draftFrom({
        ...selected, ...value, decoration: value.decoration ?? "",
        tokens: list.data?.wallpaper_palettes ? { ...value.tokens, wallpaper: value.tokens.wallpaper ?? "" } : value.tokens,
      }));
      setImportError("");
      setNotice("Palette loaded into the editor.");
    } catch {
      setImportError("Choose valid palette JSON exported from this editor.");
    }
  }

  function exportPalette() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "food-court-theme.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="appearance-panel stack">
    <div className="section-heading"><h2><Palette size={19} aria-hidden="true" /> Appearance &amp; colours</h2></div>
    <div className="surface palette-live">
      <div><small><Check size={14} aria-hidden="true" /> Live on the storefront</small><strong>{live.name}</strong></div>
      <Swatches theme={live} />
    </div>
    {scheduleIsLive && <p className="subtle">A scheduled palette is live. Publishing changes which palette takes over when the schedule ends.</p>}
    {list.error && <Problem message={list.error.message} retry={() => list.refetch()} />}
    {list.isPending && <Pending label="Loading palettes." />}
    <section className="surface stack" aria-label="Palette library">
      <div className="section-heading"><h3>Choose a palette</h3></div>
      <div className="palette-collections" role="group" aria-label="Palette collections">
        {collections.map(({ id, label }) => <Button key={id} type="button"
          aria-pressed={collection === id} variant={collection === id ? "primary" : "outline"}
          onClick={() => setCollection(id)}>{label}</Button>)}
      </div>
      {visibleThemes.length ? <div className="theme-gallery">
        {visibleThemes.map(theme => <button className={`theme-card ${theme.id === selected.id ? "selected" : ""}`}
          key={theme.id} type="button" aria-pressed={theme.id === selected.id} disabled={busy}
          onClick={() => { choose(theme); setNotice(""); }}>
          <span className="palette-card-heading"><strong>{theme.name}</strong>{theme.id === selected.id && <Check size={16} aria-hidden="true" />}</span>
          <Swatches theme={theme} />
          <small>{festivals[theme.id as keyof typeof festivals] ?? (theme.preset ? "Preset" : theme.state === "draft" ? "Draft" : "Saved")}</small>
        </button>)}
      </div> : !list.isPending && !list.error && <p className="subtle">No palettes in this collection yet.</p>}
    </section>
    <div className="palette-studio">
      <PhonePreview storefront={storefront} theme={preview} themed={selected.id !== "default" || dirty} />
      <form className="surface stack" aria-labelledby={titleId} onSubmit={event => {
        event.preventDefault();
        if (!busy && validColours && !lowContrast.length) save.mutate();
      }}>
        <h3 id={titleId}>Edit colours</h3>
        <p className="subtle">Editing {selected.name}. Preview changes before making them live.</p>
        <fieldset className="stack" disabled={busy}>
          <label className="form-field">Palette name<input value={draft.name} required maxLength={60}
            onChange={event => setDraft(value => ({ ...value, name: event.target.value }))} /></label>
          <div className="palette-wallpaper-field">
            <label className="form-field">Background image
              <select value={wallpaper ?? ""} disabled={!list.data?.wallpaper_palettes}
                onChange={event => changeToken("wallpaper", event.target.value)}>
                <option value="">Solid colour</option>
                {Object.entries(festivalWallpapers).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            {wallpaper && <span className="palette-wallpaper-sample" aria-hidden="true"
              style={{ backgroundImage: `url("${wallpaperPath(wallpaper)}")` }} />}
          </div>
          {list.data && !list.data.wallpaper_palettes && <p className="subtle">Restart the backend to save a different background image.</p>}
          <div className="colour-grid">
            {colours.map(key => <div key={key} className="form-field colour-field">
              <span className="palette-field-title">{colourFields[key]}</span>
              <div><input type="color" aria-label={`${key} colour picker`} value={String(preview.tokens[key])}
                onChange={event => changeToken(key, event.target.value)} />
              <input aria-label={`${key} hex colour`} required pattern="#[0-9a-fA-F]{6}" autoCapitalize="characters"
                spellCheck={false} maxLength={7} value={draft.tokens[key]} onChange={event => changeToken(key, event.target.value)} /></div>
            </div>)}
          </div>
          {lowContrast.length > 0 && <Problem message={`Text needs at least 4.5:1 contrast against ${lowContrast.map(key => colourFields[key].toLowerCase()).join(" and ")}.`} />}
          <details className="palette-advanced"><summary>Type, corners and decoration</summary>
            <div className="stack">
              <label className="form-field">Corner radius<input type="number" min={4} max={30} required value={draft.tokens.radius} onChange={e => changeToken("radius", Number(e.target.value))} /></label>
              <label className="form-field">Font<select value={draft.tokens.font} onChange={e => changeToken("font", e.target.value)}><option value="sans">Sans serif</option><option value="serif">Serif</option></select></label>
              <label className="form-field">Decoration<select value={draft.decoration} onChange={e => setDraft(value => ({ ...value, decoration: e.target.value }))}>
                {Object.entries(decorationOptions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
            </div>
          </details>
        </fieldset>
        {save.error && <Problem message={save.error.message} />}
        {publish.error && <Problem message={publish.error.message} />}
        <div className="secondary-actions">
          <Button type="submit" variant="outline" disabled={busy || !validColours || lowContrast.length > 0 || !draft.name.trim()}>Save as draft</Button>
          <Button type="button" disabled={busy || dirty || !list.data}
            onClick={() => publish.mutate({ theme: selected, action: "publish" })}>Publish selected</Button>
        </div>
        {dirty && <p className="subtle">Save the draft before publishing or scheduling.</p>}
        {notice && <p role="status" className="palette-notice">{notice}</p>}
      </form>
    </div>
    <form className="surface stack" onSubmit={event => {
      event.preventDefault();
      if (canSchedule && !busy) schedule.mutate(new FormData(event.currentTarget));
    }}>
      <h3><CalendarDays size={17} aria-hidden="true" /> Schedule a palette</h3>
      <p className="subtle">{selected.name} · India Standard Time (IST)</p>
      <div className="palette-dates">
        <label className="form-field">Start<input type="datetime-local" name="start" required /></label>
        <label className="form-field">End<input type="datetime-local" name="end" required /></label>
      </div>
      <Button type="submit" variant="outline" disabled={!canSchedule || busy}>Schedule theme</Button>
      {!dirty && !canSchedule && <p className="subtle">Publish this palette before scheduling it on the current server.</p>}
      <p className="subtle">Your base palette returns when the schedule ends. If dates overlap, the latest start takes priority.</p>
      {schedule.error && <Problem message={schedule.error.message} />}
      {remove.error && <Problem message={remove.error.message} />}
      {list.data?.schedules.map(row => <div className="admin-row" key={row.id}>
        <div><strong>{palettes.find(theme => theme.id === row.theme_id)?.name}</strong>
          <p>{indiaTime.format(new Date(row.starts_at))} – {indiaTime.format(new Date(row.ends_at))}</p></div>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => remove.mutate(row.id)}>Remove</Button>
      </div>)}
    </form>
    <details className="surface palette-advanced">
      <summary>Publishing history</summary>
      <div className="stack">
        <Button type="button" variant="outline" disabled={busy || !list.data}
          onClick={() => { const base = palettes.find(theme => theme.id === "default"); if (base) publish.mutate({ theme: base, action: "restore" }); }}>Reset to default</Button>
        {list.data?.events.map(event => {
          const prior = palettes.find(theme => theme.id === event.previous_id);
          return <div className="admin-row" key={event.id}>
            <div><strong>{palettes.find(theme => theme.id === event.theme_id)?.name}</strong>
              <p>{indiaTime.format(new Date(event.created_at))}</p></div>
            {prior && <Button type="button" variant="ghost" disabled={busy} onClick={() => publish.mutate({ theme: prior, action: "restore" })}>Restore {prior.name}</Button>}
          </div>;
        })}
      </div>
    </details>
    <details className="surface palette-advanced">
      <summary>Import or export palette JSON</summary>
      <div className="stack">
        <label className="form-field">Palette JSON<textarea value={importText} rows={4} onChange={event => setImportText(event.target.value)} /></label>
        {importError && <Problem message={importError} />}
        <div className="secondary-actions"><Button type="button" variant="outline" onClick={exportPalette}>Export</Button>
          <Button type="button" disabled={busy || !importText.trim()} onClick={importPalette}>Load into preview</Button></div>
      </div>
    </details>
  </div>;
}
