export const festivalWallpapers = {
  christmas: "Christmas",
  diwali: "Diwali",
  "durga-puja": "Durga Puja",
  eid: "Eid",
  "ganesh-chaturthi": "Ganesh Chaturthi",
  holi: "Holi",
  janmashtami: "Janmashtami",
  navratri: "Navratri",
  "raksha-bandhan": "Raksha Bandhan",
  uttarayan: "Uttarayan",
} as const;

export type FestivalWallpaper = keyof typeof festivalWallpapers;

export function isFestivalWallpaper(value: unknown): value is FestivalWallpaper {
  return typeof value === "string" && Object.hasOwn(festivalWallpapers, value);
}

export function wallpaperPath(id: FestivalWallpaper) {
  const folder = encodeURIComponent(`${festivalWallpapers[id]} colour pal`);
  return `/festival-palettes/${folder}/wallpaper.webp`;
}

export function themeWallpaper(theme: { id: string; preset: boolean; tokens: Record<string, string | number> }) {
  const choice = theme.tokens.wallpaper;
  if (isFestivalWallpaper(choice)) return choice;
  // A missing setting in an older preset still uses its matching wallpaper.
  if (choice === undefined && theme.preset && isFestivalWallpaper(theme.id)) return theme.id;
  return null;
}
