import json
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import parseaddr
from http.client import HTTPSConnection, HTTPException

from .config import settings


class EmailDeliveryError(Exception):
    pass


def _post_json(host: str, path: str, payload: dict, headers: dict[str, str]) -> None:
    connection = HTTPSConnection(host, timeout=5)
    try:
        connection.request(
            "POST",
            path,
            json.dumps(payload),
            headers | {"Content-Type": "application/json", "Accept": "application/json"},
        )
        response = connection.getresponse()
        response.read()
        if not 200 <= response.status < 300:
            raise EmailDeliveryError()
    except (OSError, HTTPException):
        raise EmailDeliveryError() from None
    finally:
        connection.close()


def _send_smtp(email: str, subject: str, text: str) -> None:
    message = EmailMessage()
    message["From"] = settings.otp_from_email
    message["To"] = email
    message["Subject"] = subject
    message.set_content(text)
    context = ssl.create_default_context()
    try:
        if settings.smtp_port == 465:
            with smtplib.SMTP_SSL(
                settings.smtp_host, settings.smtp_port, timeout=10, context=context
            ) as server:
                server.login(settings.smtp_user, settings.smtp_password)
                server.send_message(message)
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as server:
                server.ehlo()
                server.starttls(context=context)
                server.ehlo()
                server.login(settings.smtp_user, settings.smtp_password)
                server.send_message(message)
    except (OSError, smtplib.SMTPException):
        raise EmailDeliveryError() from None


def send_login_code(email: str, code: str) -> None:
    subject = "Your Socials sign-in code"
    text = f"Your Socials sign-in code is {code}. It expires in 5 minutes."

    if settings.smtp_host and settings.smtp_user and settings.smtp_password:
        _send_smtp(email, subject, text)
        return

    if settings.brevo_api_key:
        sender_name, sender_email = parseaddr(settings.otp_from_email)
        sender: dict[str, str] = {"email": sender_email or settings.otp_from_email}
        if sender_name:
            sender["name"] = sender_name
        _post_json(
            "api.brevo.com",
            "/v3/smtp/email",
            {
                "sender": sender,
                "to": [{"email": email}],
                "subject": subject,
                "textContent": text,
            },
            {"api-key": settings.brevo_api_key},
        )
        return

    _post_json(
        "api.resend.com",
        "/emails",
        {
            "from": settings.otp_from_email,
            "to": [email],
            "subject": subject,
            "text": text,
        },
        {"Authorization": f"Bearer {settings.resend_api_key}"},
    )
