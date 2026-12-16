import hashlib
import http.client
import json
import os
import time
import uuid
from urllib.parse import urlencode, urlsplit

from fastapi import HTTPException

from .config import cloudinary_credentials

UPLOAD_TIMEOUT_SECONDS = 20
DESTROY_TIMEOUT_SECONDS = 8


def cloudinary_enabled() -> bool:
    cloud_name, api_key, api_secret = cloudinary_credentials()
    return bool(cloud_name and api_key and api_secret)


def cloudinary_root_folder() -> str:
    return os.getenv("CLOUDINARY_FOLDER", "the-socials").strip().strip("/") or "the-socials"


def sign_params(params: dict[str, str], api_secret: str) -> str:
    parts = [
        f"{key}={params[key]}"
        for key in sorted(params)
        if params[key] != "" and key not in {"file", "cloud_name", "resource_type", "api_key", "signature"}
    ]
    payload = "&".join(parts) + api_secret
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()


def _multipart_body(
    fields: dict[str, str],
    *,
    file_field: str,
    filename: str,
    content_type: str,
    data: bytes,
) -> tuple[bytes, str]:
    boundary = f"----TheSocialsBoundary{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    for name, value in fields.items():
        chunks.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                f"{value}\r\n"
            ).encode("utf-8")
        )
    chunks.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8")
        + data
        + b"\r\n"
    )
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def _cloudinary_request(
    cloud_name: str,
    action: str,
    body: bytes,
    content_type: str,
    *,
    timeout: int,
) -> tuple[int, dict]:
    connection = http.client.HTTPSConnection("api.cloudinary.com", timeout=timeout)
    try:
        connection.request(
            "POST",
            f"/v1_1/{cloud_name}/image/{action}",
            body=body,
            headers={"Content-Type": content_type},
        )
        response = connection.getresponse()
        raw = response.read()
        try:
            payload = json.loads(raw.decode("utf-8")) if raw else {}
        except (UnicodeDecodeError, json.JSONDecodeError):
            payload = {}
        return response.status, payload if isinstance(payload, dict) else {}
    finally:
        connection.close()


def upload_photo(
    data: bytes,
    *,
    scope: str,
    entity_id: str,
    filename: str,
    content_type: str,
) -> str:
    cloud_name, api_key, api_secret = cloudinary_credentials()
    if not (cloud_name and api_key and api_secret):
        raise RuntimeError("Cloudinary credentials are not configured.")

    clean_scope = scope.strip("/")
    root = cloudinary_root_folder()
    folder = f"{root}/{clean_scope}" if clean_scope else root
    signed_fields = {
        "folder": folder,
        "invalidate": "true",
        "overwrite": "true",
        "public_id": entity_id,
        "timestamp": str(int(time.time())),
    }
    signature = sign_params(signed_fields, api_secret)
    fields = signed_fields | {"api_key": api_key, "signature": signature}
    body, header_type = _multipart_body(
        fields,
        file_field="file",
        filename=filename,
        content_type=content_type,
        data=data,
    )
    try:
        status, payload = _cloudinary_request(
            cloud_name,
            "upload",
            body,
            header_type,
            timeout=UPLOAD_TIMEOUT_SECONDS,
        )
    except OSError as error:
        raise HTTPException(502, "Could not reach Cloudinary to upload photo.") from error

    secure_url = payload.get("secure_url")
    if status >= 400 or not isinstance(secure_url, str) or not secure_url.startswith("https://"):
        detail = payload.get("error", {}).get("message") if isinstance(payload.get("error"), dict) else None
        message = f"Cloudinary photo upload failed: {detail}" if detail else "Cloudinary photo upload failed."
        raise HTTPException(502, message)
    return secure_url


def extract_public_id(photo_url: str | None) -> str | None:
    if not photo_url:
        return None
    parsed = urlsplit(photo_url)
    if parsed.scheme != "https" or not parsed.hostname or not parsed.hostname.endswith("cloudinary.com"):
        return None
    marker = "/image/upload/"
    if marker not in parsed.path:
        return None
    remainder = parsed.path.split(marker, 1)[1].lstrip("/")
    segments = [segment for segment in remainder.split("/") if segment]
    if segments and len(segments[0]) > 1 and segments[0][0] == "v" and segments[0][1:].isdigit():
        segments = segments[1:]
    if not segments:
        return None
    joined = "/".join(segments)
    if "." in segments[-1]:
        joined = joined.rsplit(".", 1)[0]
    return joined or None


def delete_photo(photo_url: str | None) -> None:
    public_id = extract_public_id(photo_url)
    if not public_id or not cloudinary_enabled():
        return
    cloud_name, api_key, api_secret = cloudinary_credentials()
    signed_fields = {
        "invalidate": "true",
        "public_id": public_id,
        "timestamp": str(int(time.time())),
    }
    signature = sign_params(signed_fields, api_secret)
    fields = signed_fields | {"api_key": api_key, "signature": signature}
    encoded = urlencode(fields).encode("utf-8")
    try:
        _cloudinary_request(
            cloud_name,
            "destroy",
            encoded,
            "application/x-www-form-urlencoded",
            timeout=DESTROY_TIMEOUT_SECONDS,
        )
    except OSError:
        return
