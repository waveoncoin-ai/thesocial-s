"""Create environment files without replacing existing settings."""

from pathlib import Path
from secrets import token_hex

root = Path(__file__).resolve().parents[1]
backend_env = root / "backend" / ".env"
frontend_env = root / "frontend" / ".env"
values = {
    "DATABASE_URL": "",
    "DIRECT_URL": "",
    "DATABASE_SCHEMA": "foodcourt",
    "APP_SECRET": token_hex(32),
    "BREVO_API_KEY": "",
    "RESEND_API_KEY": "",
    "OTP_FROM_EMAIL": "",
    "SUPER_ADMIN_EMAIL": "",
    "SUPER_ADMIN_PASSWORD": "",
    "ALLOWED_ORIGINS": "",
}
try:
    with backend_env.open("x", encoding="utf-8") as output:
        output.writelines(f"{key}={value}\n" for key, value in values.items())
except FileExistsError:
    print("Using existing backend/.env settings.")
else:
    print("Generated backend/.env. Configure Supabase, email delivery and the storefront origin before starting.")

frontend_defaults = frontend_env.with_name(".env.example").read_text(encoding="utf-8")
try:
    with frontend_env.open("x", encoding="utf-8") as output:
        output.write(frontend_defaults)
except FileExistsError:
    print("Using existing frontend/.env settings.")
else:
    print("Generated frontend/.env.")
