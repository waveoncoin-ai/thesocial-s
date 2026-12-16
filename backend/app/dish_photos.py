import binascii
from base64 import b64decode
from io import BytesIO

from fastapi import HTTPException
from PIL import Image, ImageOps

MAX_PHOTO_BYTES = 5 * 1024 * 1024
MAX_PHOTO_BASE64 = 4 * ((MAX_PHOTO_BYTES + 2) // 3)


def dish_photo(encoded: str) -> bytes:
    try:
        raw = b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as error:
        raise HTTPException(422, "Choose a valid JPEG, PNG or WebP photo.") from error
    if len(raw) > MAX_PHOTO_BYTES:
        raise HTTPException(413, "Choose a photo no larger than 5 MB.")
    try:
        with Image.open(BytesIO(raw), formats=("JPEG", "PNG", "WEBP")) as source:
            if source.width * source.height > 40_000_000:
                raise HTTPException(422, "Choose a photo under 40 megapixels.")
            photo = ImageOps.exif_transpose(source)
            photo.thumbnail((1000, 1000))
            output = BytesIO()
            photo.convert("RGB").save(output, format="WEBP", quality=83)
            return output.getvalue()
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "Choose a valid JPEG, PNG or WebP photo.") from error


def craving_photo(encoded: str) -> bytes:
    """Validate and resize an uploaded PNG (preserving alpha transparency)."""
    try:
        raw = b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as error:
        raise HTTPException(422, "Choose a valid PNG photo.") from error
    if len(raw) > MAX_PHOTO_BYTES:
        raise HTTPException(413, "Choose a photo no larger than 5 MB.")
    try:
        with Image.open(BytesIO(raw), formats=("PNG", "WEBP", "JPEG")) as source:
            if source.width * source.height > 40_000_000:
                raise HTTPException(422, "Choose a photo under 40 megapixels.")
            photo = ImageOps.exif_transpose(source)
            photo.thumbnail((512, 512))
            output = BytesIO()
            photo.convert("RGBA").save(output, format="PNG", optimize=True)
            return output.getvalue()
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "Choose a valid PNG photo.") from error
