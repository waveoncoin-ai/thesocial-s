import json
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import parseaddr
from http.client import HTTPSConnection, HTTPException
from queue import Empty, Full, LifoQueue
from time import monotonic

from .config import settings


class EmailDeliveryError(Exception):
    pass


_smtp_connections: LifoQueue[tuple[smtplib.SMTP, float]] = LifoQueue(maxsize=4)
_smtp_idle_seconds = 60
_tls_context = ssl.create_default_context()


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


def _connect_smtp() -> smtplib.SMTP:
    if settings.smtp_port == 465:
        server = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=10, context=_tls_context)
    else:
        server = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10)
    try:
        if settings.smtp_port != 465:
            server.starttls(context=_tls_context)
        server.login(settings.smtp_user, settings.smtp_password)
    except (OSError, smtplib.SMTPException):
        server.close()
        raise
    return server


def _smtp_connection() -> smtplib.SMTP:
    try:
        server, returned_at = _smtp_connections.get_nowait()
    except Empty:
        return _connect_smtp()
    try:
        if monotonic() - returned_at < _smtp_idle_seconds and server.noop()[0] == 250:
            return server
    except (OSError, smtplib.SMTPException):
        pass
    server.close()
    return _connect_smtp()


def _send_smtp(email: str, subject: str, text: str) -> None:
    message = EmailMessage()
    message["From"] = settings.otp_from_email
    message["To"] = email
    message["Subject"] = subject
    message.set_content(text)
    server = None
    try:
        server = _smtp_connection()
        server.send_message(message)
    except (OSError, smtplib.SMTPException):
        # Delivery may already have been accepted if the response was lost.
        if server is not None:
            server.close()
        raise EmailDeliveryError() from None
    try:
        _smtp_connections.put_nowait((server, monotonic()))
    except Full:
        server.close()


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
