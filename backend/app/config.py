import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote, urlsplit

from dotenv import load_dotenv

BACKEND_DIRECTORY = Path(__file__).resolve().parents[1]
VENDOR_ADMIN_PATH = "/vendor-admin"
load_dotenv(BACKEND_DIRECTORY / ".env")


def enabled(name: str) -> bool:
    return os.getenv(name, "").casefold() in {"1", "true", "yes"}


def cloudinary_credentials() -> tuple[str, str, str]:
    cloud_name = os.getenv("CLOUDINARY_CLOUD_NAME", "").strip()
    api_key = os.getenv("CLOUDINARY_API_KEY", "").strip()
    api_secret = os.getenv("CLOUDINARY_API_SECRET", "").strip()
    raw_url = os.getenv("CLOUDINARY_URL", "").strip()
    if raw_url and not (cloud_name and api_key and api_secret):
        parsed = urlsplit(raw_url)
        if parsed.scheme == "cloudinary":
            cloud_name = cloud_name or (parsed.hostname or "").strip()
            api_key = api_key or unquote(parsed.username or "").strip()
            api_secret = api_secret or unquote(parsed.password or "").strip()
    return cloud_name, api_key, api_secret


@dataclass(frozen=True)
class Settings:
    database_url: str = os.getenv("DATABASE_URL", "").strip()
    direct_database_url: str | None = os.getenv("DIRECT_URL", "").strip() or None
    database_schema: str = os.getenv("DATABASE_SCHEMA", "").strip() or "foodcourt"
    super_email: str = os.getenv("SUPER_ADMIN_EMAIL", "").strip().casefold()
    super_password: str = os.getenv("SUPER_ADMIN_PASSWORD", "")
    allowed_origins: tuple[str, ...] = tuple(
        value.strip() for value in os.getenv("ALLOWED_ORIGINS", "").split(",") if value.strip()
    )
    secret: str = os.getenv("APP_SECRET", "")
    push_private_key: str = os.getenv("PUSH_VAPID_PRIVATE_KEY", "").strip()
    push_subject: str = os.getenv("PUSH_VAPID_SUBJECT", "").strip()
    external_push_worker: bool = enabled("EXTERNAL_PUSH_WORKER")
    brevo_api_key: str = os.getenv("BREVO_API_KEY", "").strip()
    resend_api_key: str = os.getenv("RESEND_API_KEY", "").strip()
    smtp_host: str = os.getenv("SMTP_HOST", "").strip()
    smtp_port: int = int(os.getenv("SMTP_PORT", "587") or "587")
    smtp_user: str = os.getenv("SMTP_USER", "").strip()
    smtp_password: str = os.getenv("SMTP_PASSWORD", "").strip()
    otp_from_email: str = os.getenv("OTP_FROM_EMAIL", "").strip()
    cloudinary_cloud_name: str = cloudinary_credentials()[0]
    cloudinary_api_key: str = cloudinary_credentials()[1]
    cloudinary_api_secret: str = cloudinary_credentials()[2]
    cloudinary_folder: str = (
        os.getenv("CLOUDINARY_FOLDER", "the-socials").strip().strip("/") or "the-socials"
    )

    def validate(self) -> None:
        if len(self.secret) < 32:
            raise RuntimeError("Set APP_SECRET to at least 32 characters")
        has_smtp = bool(self.smtp_host and self.smtp_user and self.smtp_password)
        email_key = self.brevo_api_key or self.resend_api_key
        if not (has_smtp or email_key) or not self.otp_from_email:
            raise RuntimeError(
                "Set SMTP_HOST/SMTP_USER/SMTP_PASSWORD or BREVO_API_KEY/RESEND_API_KEY and OTP_FROM_EMAIL for email sign-in"
            )
        if email_key and (not email_key.isascii() or any(char.isspace() for char in email_key)):
            raise RuntimeError("Set BREVO_API_KEY (or RESEND_API_KEY) to a valid sending key")
        if has_smtp and not 1 <= self.smtp_port <= 65535:
            raise RuntimeError("Set SMTP_PORT to a valid port number")
        cloud_parts = (self.cloudinary_cloud_name, self.cloudinary_api_key, self.cloudinary_api_secret)
        if any(cloud_parts) and not all(cloud_parts):
            raise RuntimeError(
                "Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET together"
            )
        https_origins = (urlsplit(origin) for origin in self.allowed_origins)
        if not any(origin.scheme == "https" and origin.hostname for origin in https_origins):
            raise RuntimeError("Include the HTTPS storefront origin in ALLOWED_ORIGINS")


settings = Settings()
