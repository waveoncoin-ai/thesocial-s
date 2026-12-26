import re
import secrets
from collections import defaultdict
from datetime import date

from fastapi import HTTPException, Request, Response
from sqlalchemy import select, tuple_
from sqlalchemy.orm import Session, aliased

from .models import Cart, Craving, Offer, Order, Product, Shop, ShopOrder, identifier
from .security import CART, cookie, digest
from .upi import payment_pending, payment_qr_data_url, payment_uri

MAX_QUANTITY = 20
MAX_LINES = 40
NEXT_STATUS = {
    "received": "accepted",
    "accepted": "ready",
}


def order_status(status: str) -> str:
    # Orders started under the previous workflow can go straight to ready.
    return "accepted" if status == "preparing" else status


def resolved_photo_url(row: Shop | Product | Craving, resource: str) -> str | None:
    if row.photo_url:
        return row.photo_url
    if row.photo_version:
        return f"/api/v1/{resource}/{row.id}/photo/{row.photo_version}"
    return None


def shop_json(shop: Shop) -> dict:
    return {
        "id": shop.id,
        "name": shop.name,
        "cuisine": shop.cuisine,
        "photo": shop.photo,
        "photo_url": resolved_photo_url(shop, "shops"),
        "description": shop.description,
        "stall": shop.stall,
        "active": shop.active,
        "accepting": shop.accepting,
        "upi_enabled": shop.upi_id is not None,
    }


def vegetarian_labels(labels: list | None) -> list:
    # Preserve other dietary information, but the food court is vegetarian-only.
    conflicting = {"vegetarian", "veg", "nonvegetarian", "nonveg", "meat", "egg", "eggs", "containsmeat", "containsegg", "containseggs"}
    return [label for label in (labels or []) if isinstance(label, str)
            and re.sub(r"[^a-z]", "", label.casefold()) not in conflicting] + ["Vegetarian"]


def product_json(product: Product) -> dict:
    return {
        "id": product.id,
        "shop_id": product.shop_id,
        "name": product.name,
        "description": product.description,
        "category": product.category,
        "price": product.price,
        "photo": product.photo,
        "photo_url": resolved_photo_url(product, "products"),
        "dietary": vegetarian_labels(product.dietary),
        "options": product.options,
        "available": product.available,
    }


def offer_json(offer: Offer) -> dict:
    return {
        "id": offer.id,
        "shop_id": offer.shop_id,
        "title": offer.title,
        "description": offer.description,
        "percent": offer.percent,
        "minimum": offer.minimum,
    }


def craving_json(craving: Craving) -> dict:
    return {
        "id": craving.id,
        "name": craving.name,
        "min_price": craving.min_price,
        "sort_order": craving.sort_order,
        "photo": craving.photo,
        "photo_url": resolved_photo_url(craving, "cravings"),
        "active": craving.active,
    }


def cart_for(
    db: Session, request: Request, response: Response, create: bool = False, *, lock: bool = False
) -> Cart | None:
    token = request.cookies.get(CART, "")
    cart = None
    if token:
        cart_id = digest(token)
        cart = db.get(Cart, cart_id, with_for_update=create or lock)
    if not cart and create:
        token = secrets.token_urlsafe(32)
        cart = Cart(id=digest(token), items=[])
        db.add(cart)
        cookie(response, CART, token, 30 * 86400)
    return cart


def add_line(
    db: Session,
    cart: Cart,
    product_id: str,
    quantity: int,
    options: list[str],
    note: str,
    *,
    move_to_top: bool = True,
) -> None:
    row = db.execute(
        select(Product, Shop).join(Shop, Product.shop_id == Shop.id).where(Product.id == product_id)
    ).first()
    product, shop = row if row else (None, None)
    if (
        not product
        or product.removed
        or not product.available
        or not shop
        or shop.removed
        or not shop.active
        or not shop.accepting
    ):
        raise HTTPException(409, "This item is currently unavailable.")
    chosen = sorted(set(options))
    if set(chosen) - {option["id"] for option in product.options}:
        raise HTTPException(422, "One of the selected extras is unavailable.")
    items = list(cart.items)
    for index, item in enumerate(items):
        if (item["product_id"], item["options"], item["note"]) == (
            product.id,
            chosen,
            note,
        ):
            updated = item["quantity"] + quantity
            if updated > MAX_QUANTITY:
                raise HTTPException(422, "This item reached its quantity limit.")
            updated_item = item | {"quantity": updated}
            if move_to_top and index > 0:
                items.pop(index)
                items.insert(0, updated_item)
            else:
                items[index] = updated_item
            break
    else:
        if len(items) >= MAX_LINES:
            raise HTTPException(422, "Your cart reached its item limit.")
        items.insert(
            0,
            {
                "id": identifier(),
                "product_id": product.id,
                "quantity": quantity,
                "options": chosen,
                "note": note,
            },
        )
    cart.items = items


def quote(db: Session, cart: Cart | None, *, shop_id: str | None = None) -> dict:
    groups = {}
    items = cart.items if cart else []
    product_ids = {item["product_id"] for item in items}
    products_by_id: dict[str, Product] = {}
    shops_by_id: dict[str, Shop] = {}
    if product_ids:
        for product, shop in db.execute(
            select(Product, Shop).join(Shop, Product.shop_id == Shop.id).where(Product.id.in_(product_ids))
        ):
            products_by_id[product.id] = product
            if shop_id is None or shop.id == shop_id:
                shops_by_id[shop.id] = shop
    for item in items:
        product = products_by_id.get(item["product_id"])
        if not product:
            raise HTTPException(
                409, "An item was removed from the menu. Clear your cart and try again."
            )
        if shop_id is not None and product.shop_id != shop_id:
            continue
        shop = shops_by_id.get(product.shop_id)
        if not shop:
            raise HTTPException(
                409, "An item was removed from the menu. Clear your cart and try again."
            )
        group = groups.setdefault(
            shop.id,
            {"shop": shop_json(shop), "items": [], "subtotal": 0, "discount": 0},
        )
        options = [option for option in product.options if option["id"] in item["options"]]
        unit_price = product.price + sum(option["price"] for option in options)
        available = (
            not product.removed
            and product.available
            and not shop.removed
            and shop.active
            and shop.accepting
            and len(options) == len(item["options"])
        )
        line = item | {
            "name": product.name,
            "options": options,
            "option_ids": item["options"],
            "unit_price": unit_price,
            "total": unit_price * item["quantity"],
            "available": available,
            "photo_url": resolved_photo_url(product, "products"),
        }
        group["subtotal"] += line["total"]
        group["items"].append(line)
    active_offers = defaultdict(list)
    if groups:
        for offer in db.scalars(
            select(Offer).where(Offer.shop_id.in_(groups), Offer.active.is_(True), Offer.removed.is_(False))
        ):
            active_offers[offer.shop_id].append(offer)
    for group_shop_id, group in groups.items():
        group["discount"] = max(
            (
                group["subtotal"] * offer.percent // 100
                for offer in active_offers[group_shop_id]
                if group["subtotal"] >= offer.minimum
            ),
            default=0,
        )
        group["total"] = group["subtotal"] - group["discount"]
        group["count"] = sum(line["quantity"] for line in group["items"])
        group["ready"] = all(line["available"] for line in group["items"])
    subtotal = sum(group["subtotal"] for group in groups.values())
    discount = sum(group["discount"] for group in groups.values())
    return {
        "groups": list(groups.values()),
        "count": sum(group["count"] for group in groups.values()),
        "subtotal": subtotal,
        "discount": discount,
        "total": subtotal - discount,
        "ready": bool(groups) and all(group["ready"] for group in groups.values()),
    }


def shop_order_json(
    order: ShopOrder,
    *,
    payment_links: bool = False,
    order_number: int | None = None,
    business_date: date | None = None,
    audit: bool = False,
    customer_name: str | None = None,
    customer_phone: str | None = None,
) -> dict:
    data = {
        "id": order.id,
        "order_id": order.order_id,
        "order_number": order_number,
        "business_date": business_date.isoformat() if business_date else None,
        "shop_id": order.shop_id,
        "shop_name": order.shop_name,
        "stall": order.stall,
        "items": order.items,
        "status": order_status(order.status),
        "subtotal": order.subtotal,
        "discount": order.discount,
        "updated_at": order.updated_at.isoformat() + "Z",
        "payment_status": (
            "pending" if payment_pending(order) else "confirmed" if order.upi_id else "not_required"
        ),
    }
    if payment_links and payment_pending(order):
        uri = payment_uri(order)
        data["upi_payment"] = {
            "payee": order.upi_id,
            "uri": uri,
            "qr_url": f"/api/v1/orders/{order.order_id}/shops/{order.id}/upi-qr.png",
            "qr_data_url": payment_qr_data_url(uri),
        }
    if audit:
        data["customer_name"] = customer_name
        data["customer_phone"] = customer_phone
        if order.upi_id:
            data["upi_payee"] = order.upi_id
            data["upi_bank_reference"] = order.upi_bank_reference
    return data


def order_json(
    db: Session,
    order: Order,
    *,
    payment_links: bool = False,
    children: list[ShopOrder] | None = None,
) -> dict:
    if children is None:
        children = db.scalars(
            select(ShopOrder).where(ShopOrder.order_id == order.id).order_by(ShopOrder.stall)
        ).all()
    payments = [child for child in children if child.upi_id]
    paid_at = order.created_at if not payments else (
        None if any(payment_pending(child) for child in payments)
        else max(child.upi_confirmed_at for child in payments)
    )
    return {
        "id": order.id,
        "order_number": order.order_number,
        "business_date": order.business_date.isoformat(),
        "subtotal": order.subtotal,
        "discount": order.discount,
        "total": order.total,
        "created_at": order.created_at.isoformat() + "Z",
        "paid_at": paid_at.isoformat() + "Z" if paid_at else None,
        "shops": [shop_order_json(child, payment_links=payment_links, order_number=order.order_number,
                                  business_date=order.business_date) for child in children],
    }


def customer_orders_json(db: Session, user_id: str, *, before: str | None = None, size: int = 50) -> list[dict]:
    # Page parents first so a multi-shop order is never split across pages.
    query = select(Order).where(Order.user_id == user_id)
    if before:
        cursor = aliased(Order)
        boundary = select(cursor.created_at, cursor.id).where(
            cursor.user_id == user_id, cursor.id == before
        ).scalar_subquery()
        query = query.where(tuple_(Order.created_at, Order.id) < boundary)
    recent = aliased(Order, query.order_by(Order.created_at.desc(), Order.id.desc()).limit(size).subquery())
    rows = db.execute(
        select(recent, ShopOrder)
        .outerjoin(ShopOrder, ShopOrder.order_id == recent.id)
        .order_by(recent.created_at.desc(), recent.id.desc(), ShopOrder.stall, ShopOrder.id)
    )
    grouped: dict[str, tuple[Order, list[ShopOrder]]] = {}
    for order, child in rows:
        _, children = grouped.setdefault(order.id, (order, []))
        if child is not None:
            children.append(child)
    return [order_json(db, order, children=children) for order, children in grouped.values()]
