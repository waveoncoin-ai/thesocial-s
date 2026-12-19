from base64 import b64encode
from functools import lru_cache
from io import BytesIO
from urllib.parse import quote, urlencode

import qrcode

from .models import ShopOrder


def payment_pending(order: ShopOrder) -> bool:
    return order.upi_id is not None and order.upi_confirmed_at is None


def payment_uri(order: ShopOrder) -> str:
    rupees, paise = divmod(order.subtotal - order.discount, 100)
    fields = {
        "pa": order.upi_id,
        "pn": order.shop_name,
        "tr": order.id,
        "tn": f"The Socials order {order.id[:8].upper()}",
        "am": f"{rupees}.{paise:02d}",
        "cu": "INR",
    }
    if order.upi_mcc:
        fields["mc"] = order.upi_mcc
    return "upi://pay?" + urlencode(fields, quote_via=quote)


@lru_cache(maxsize=128)
def payment_qr(uri: str) -> bytes:
    image = qrcode.make(uri, box_size=6, border=4)
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def payment_qr_data_url(uri: str) -> str:
    return "data:image/png;base64," + b64encode(payment_qr(uri)).decode("ascii")
