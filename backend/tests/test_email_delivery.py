import smtplib
from dataclasses import replace
from queue import LifoQueue
from unittest.mock import Mock

import pytest

from app import email_delivery


def test_smtp_reuses_tls_connection_and_does_not_retry_an_uncertain_send(monkeypatch):
    first = Mock(spec=smtplib.SMTP)
    first.noop.return_value = (250, b"OK")
    second = Mock(spec=smtplib.SMTP)
    connect = Mock(side_effect=[first, second])
    monkeypatch.setattr(email_delivery, "_smtp_connections", LifoQueue(maxsize=4))
    monkeypatch.setattr(email_delivery.smtplib, "SMTP", connect)
    monkeypatch.setattr(
        email_delivery,
        "settings",
        replace(
            email_delivery.settings,
            smtp_host="mail.example.test",
            smtp_port=2525,
            smtp_user="fixture-user",
            smtp_password="fixture-password",
        ),
    )

    email_delivery.send_login_code("first@example.com", "123456")
    email_delivery.send_login_code("second@example.com", "234567")
    assert connect.call_count == 1
    first.starttls.assert_called_once()
    first.login.assert_called_once()
    assert first.send_message.call_count == 2

    first.noop.side_effect = smtplib.SMTPServerDisconnected("idle connection closed")
    second.send_message.side_effect = smtplib.SMTPServerDisconnected("response lost")
    with pytest.raises(email_delivery.EmailDeliveryError):
        email_delivery.send_login_code("third@example.com", "345678")
    assert connect.call_count == 2
    first.close.assert_called_once()
    second.send_message.assert_called_once()
    second.close.assert_called_once()
