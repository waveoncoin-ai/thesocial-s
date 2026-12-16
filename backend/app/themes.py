import re

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Branding, Theme, ThemeSchedule, utcnow

PALETTES = {
    "default": ("Default", "#EA580C", "#FFB703", "#F97316", "#FFF7ED", "#262626", ""),
    "diwali": ("Diwali", "#591B65", "#FFB703", "#F97316", "#FFF4D6", "#30102E", "diya"),
    "navratri": (
        "Navratri",
        "#B91C1C",
        "#EAB308",
        "#F97316",
        "#FFF7E6",
        "#450A0A",
        "garba",
    ),
    "durga-puja": (
        "Durga Puja",
        "#9F1239",
        "#D4AF37",
        "#EA580C",
        "#FFF1F2",
        "#4C0519",
        "floral",
    ),
    "holi": ("Holi", "#EC4899", "#8B5CF6", "#22C55E", "#FFF1F7", "#3B0764", "confetti"),
    "uttarayan": (
        "Uttarayan",
        "#0284C7",
        "#F97316",
        "#FACC15",
        "#F0F9FF",
        "#164E63",
        "kite",
    ),
    "ganesh-chaturthi": (
        "Ganesh Chaturthi",
        "#C2410C",
        "#F59E0B",
        "#9F1239",
        "#FFF7ED",
        "#431407",
        "floral",
    ),
    "janmashtami": (
        "Janmashtami",
        "#1D4ED8",
        "#0F766E",
        "#EAB308",
        "#EFF6FF",
        "#172554",
        "floral",
    ),
    "raksha-bandhan": (
        "Raksha Bandhan",
        "#BE185D",
        "#F59E0B",
        "#9D174D",
        "#FDF2F8",
        "#500724",
        "floral",
    ),
    "onam": ("Onam", "#14603A", "#E5B947", "#CC4A31", "#FFF9E8", "#183C2E", "floral"),
    "pongal": ("Pongal", "#8C3818", "#F9C74F", "#487632", "#FFF5DB", "#492A21", "floral"),
    "eid": ("Eid", "#126659", "#E8C573", "#1D847C", "#F0FAF4", "#163932", "floral"),
    "christmas": (
        "Christmas",
        "#166534",
        "#B91C1C",
        "#D4AF37",
        "#FFFBEB",
        "#14291C",
        "confetti",
    ),
    "dark": ("Premium Dark", "#D4AF37", "#262626", "#B8860B", "#141414", "#F5F5F5", ""),
}
FESTIVAL_HEADERS = {"onam": "#153F28", "pongal": "#663026", "eid": "#12443D"}
FESTIVAL_WALLPAPERS = frozenset({
    "christmas", "diwali", "durga-puja", "eid", "ganesh-chaturthi", "holi",
    "janmashtami", "navratri", "raksha-bandhan", "uttarayan",
})

# The first three colours follow the supplied reference boards. The lighter
# surfaces keep the artwork and menu text readable on a phone.
FESTIVAL_COLOURS = {
    "christmas": ("#1B2D1D", "#E7D0AE", "#721C1F", "#FFFAF0", "#253229", "#203524", "#FFFCF7", "#E9DBC6"),
    "diwali": ("#BE0407", "#F2C979", "#F28729", "#FFF9EE", "#4A2116", "#570301", "#FFFDF7", "#F0D9B2"),
    "durga-puja": ("#9F1239", "#F0CE87", "#D14461", "#FFF7F7", "#4C1423", "#6D152B", "#FFFBFA", "#ECD5D9"),
    "eid": ("#2D3045", "#C0A982", "#643544", "#F8F7F2", "#303344", "#442D3C", "#FFFDF8", "#E1D9D2"),
    "ganesh-chaturthi": ("#833126", "#E7B747", "#C96627", "#FFF8EC", "#3E2B20", "#4A4C32", "#FFFCF5", "#E8DAC5"),
    "holi": ("#D52887", "#F0C500", "#FF7900", "#FFF7F3", "#401119", "#52162D", "#FFFCF6", "#F1D9DD"),
    "janmashtami": ("#075C61", "#E5BC61", "#209B79", "#F3FBF8", "#173B3C", "#003A3E", "#F9FFFC", "#D8E7DC"),
    "navratri": ("#047049", "#FFC01B", "#EB4F39", "#FFF8E9", "#173935", "#064A56", "#FFFDF5", "#EDDFBF"),
    "raksha-bandhan": ("#086B77", "#FFB63E", "#E86A62", "#FFF7F4", "#26363E", "#134955", "#FFFCFA", "#EBD8D2"),
    "uttarayan": ("#1273A9", "#FFCA67", "#CA4A79", "#F4FBFF", "#153E54", "#1C5276", "#FCFEFF", "#D6E9F4"),
}
COLOURS = {
    "primary",
    "secondary",
    "accent",
    "background",
    "foreground",
    "card",
    "header",
    "border",
}
HEX = re.compile(r"#[0-9a-fA-F]{6}\Z")


class ThemeInput(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    tokens: dict[str, str | int]
    decoration: str = Field(default="", max_length=24)
    parent_id: str | None = Field(default=None, max_length=32)


def preset_tokens(primary, secondary, accent, background, foreground) -> dict:
    dark = background == "#141414"
    return {
        "primary": primary,
        "secondary": secondary,
        "accent": accent,
        "background": background,
        "foreground": foreground,
        "card": "#212121" if dark else "#FFFCF8",
        "header": "#272522" if dark else "#352017",
        "border": "#5A5247" if dark else "#E8D9CA",
        "radius": 18,
        "font": "sans",
    }


def festival_tokens(preset_id: str, original: dict) -> dict:
    colours = FESTIVAL_COLOURS.get(preset_id)
    if colours is None:
        return original
    keys = ("primary", "secondary", "accent", "background", "foreground", "header", "card", "border")
    return original | dict(zip(keys, colours, strict=True)) | {
        "wallpaper": preset_id if preset_id in FESTIVAL_WALLPAPERS else "",
    }


def luminance(colour: str) -> float:
    values = [int(colour[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    channels = [
        value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in values
    ]
    return sum(value * weight for value, weight in zip(channels, (0.2126, 0.7152, 0.0722)))


def contrast(first: str, second: str) -> float:
    high, low = sorted([luminance(first), luminance(second)], reverse=True)
    return (high + 0.05) / (low + 0.05)


def ink(background: str) -> str:
    return max(("#000000", "#FFFFFF"), key=lambda candidate: contrast(background, candidate))


def validate_tokens(tokens: dict) -> None:
    if set(tokens) - {"wallpaper"} != COLOURS | {"radius", "font"}:
        raise HTTPException(422, "The theme must include every colour, radius and font.")
    wallpaper = tokens.get("wallpaper", "")
    if wallpaper != "" and wallpaper not in FESTIVAL_WALLPAPERS:
        raise HTTPException(422, "Choose a wallpaper from the festival library.")
    if any(not isinstance(tokens[key], str) or not HEX.fullmatch(tokens[key]) for key in COLOURS):
        raise HTTPException(422, "Colours must use six-digit hex values.")
    if not isinstance(tokens["radius"], int) or not 4 <= tokens["radius"] <= 30:
        raise HTTPException(422, "Corner radius must be between 4 and 30.")
    if tokens["font"] not in {"sans", "serif"}:
        raise HTTPException(422, "Select a supported font.")
    for surface in ("background", "card"):
        if contrast(tokens["foreground"], tokens[surface]) < 4.5:
            raise HTTPException(422, f"Text needs at least 4.5:1 contrast against {surface}.")


def present(theme: Theme) -> dict:
    tokens = festival_tokens(theme.id, theme.tokens) if theme.preset else theme.tokens
    return {
        "id": theme.id,
        "name": theme.name,
        "decoration": theme.decoration,
        "preset": theme.preset,
        "state": theme.state,
        "tokens": tokens
        | {
            "primary-foreground": ink(tokens["primary"]),
            "secondary-foreground": ink(tokens["secondary"]),
            "header-foreground": ink(tokens["header"]),
        },
    }


def current(session: Session, branding: Branding) -> Theme:
    now = utcnow()
    schedule = session.scalar(
        select(ThemeSchedule)
        .where(ThemeSchedule.starts_at <= now, ThemeSchedule.ends_at > now)
        .order_by(
            ThemeSchedule.starts_at.desc(),
            ThemeSchedule.created_at.desc(),
            ThemeSchedule.id,
        )
        .limit(1)
    )
    theme_id = schedule.theme_id if schedule else branding.published_theme_id
    return session.get(Theme, theme_id) or session.get(Theme, "default")
