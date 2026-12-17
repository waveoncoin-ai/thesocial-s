from base64 import b64encode
from datetime import UTC, datetime, timedelta
from io import BytesIO
from uuid import uuid4

from fastapi.testclient import TestClient
from PIL import Image

from app.db import SessionLocal
from app.main import app
from app.models import Order, ShopOrder
from app.seed import seed
from app.themes import PALETTES, preset_tokens, validate_tokens

P = "/api/v1"


def admin(email, password):
    client = TestClient(app, base_url="https://testserver")
    assert (
        client.post(f"{P}/auth/admin", json={"email": email, "password": password}).status_code
        == 200
    )
    return client


def test_shop_profile_and_offers_are_owned_and_published(customer):
    photo = BytesIO()
    Image.new("RGB", (32, 18), "#d48339").save(photo, "PNG")
    profile = {
        "name": "Wood Fire Kitchen",
        "cuisine": "Wood-fired pizza",
        "stall": "A08",
        "description": "Hand-stretched pizza from our stone oven.",
        "photo_base64": b64encode(photo.getvalue()).decode("ascii"),
    }
    offer = {
        "request_id": uuid4().hex,
        "title": "Lunch special",
        "description": "A discount on your kitchen order.",
        "percent": 15,
        "minimum": 25000,
        "active": True,
    }
    own = f"{P}/admin/shops/ember-pizza"
    other = f"{P}/admin/shops/chaat-club"
    with (
        admin("ember-pizza@tiffinlane.test", "test-shop-pass") as shop,
        admin("chaat-club@tiffinlane.test", "test-shop-pass") as other_shop,
        admin("super@tiffinlane.test", "test-admin-pass") as super_admin,
    ):
        denied = shop.put(f"{other}/profile", json=profile)
        assert denied.status_code == 404, denied.json()
        assert super_admin.put(f"{own}/profile", json=profile).status_code == 403
        assert shop.put(f"{own}/profile", json=profile | {"stall": ""}).status_code == 422
        saved = shop.put(f"{own}/profile", json=profile)
        assert saved.status_code == 200
        public = customer.get(f"{P}/shops/ember-pizza").json()["shop"]
        assert "prep_minutes" not in saved.json() and "prep_minutes" not in public
        assert {key: public[key] for key in profile if key != "photo_base64"} == {
            key: value for key, value in profile.items() if key != "photo_base64"
        }
        src = public["photo_url"]
        photo_reply = customer.get(src)
        assert photo_reply.status_code == 200
        assert photo_reply.headers["content-type"] == "image/webp"
        admin_src = src.replace(f"{P}/shops/", f"{P}/admin/shops/")
        assert other_shop.get(admin_src).status_code == 404
        assert shop.get(admin_src).status_code == 200
        assert shop.put(f"{own}/profile", json=profile | {"photo_base64": None}).json()["photo_url"] is None
        assert customer.get(src).status_code == 404

        assert shop.post(f"{other}/offers", json=offer).status_code == 404
        assert super_admin.post(f"{own}/offers", json=offer).status_code == 403
        created = shop.post(f"{own}/offers", json=offer)
        assert created.status_code == 201
        offer_id = created.json()["id"]
        assert shop.post(f"{own}/offers", json=offer).json()["id"] == offer_id
        assert other_shop.put(f"{other}/offers/{offer_id}", json=offer).status_code == 404
        assert super_admin.delete(f"{own}/offers/{offer_id}").status_code == 403
        assert offer_id in {row["id"] for row in customer.get(f"{P}/shops/ember-pizza").json()["offers"]}
        assert offer_id not in {row["id"] for row in other_shop.get(f"{P}/admin/dashboard").json()["offers"]}
        cart = customer.post(f"{P}/cart/items", json={"product_id": "ember-pizza-1"}).json()
        assert cart["discount"] == cart["subtotal"] * offer["percent"] // 100
        assert shop.put(f"{own}/offers/{offer_id}", json=offer | {"active": False}).json()["active"] is False
        assert offer_id not in {row["id"] for row in customer.get(f"{P}/shops/ember-pizza").json()["offers"]}
        assert customer.get(f"{P}/cart").json()["discount"] == 0
        assert shop.delete(f"{own}/offers/{offer_id}").status_code == 200
        assert offer_id not in {row["id"] for row in shop.get(f"{P}/admin/dashboard").json()["offers"]}
        assert shop.delete(f"{own}/offers/ember-pizza-deal").status_code == 200
        seed()
        assert "ember-pizza-deal" not in {row["id"] for row in shop.get(f"{P}/admin/dashboard").json()["offers"]}


def test_dish_management_scoped_to_shop_and_safe_for_existing_carts(customer):
    photo = BytesIO()
    Image.new("RGB", (20, 16), "#d48339").save(photo, "PNG")
    attributes = {
        "name": "Basil toast",
        "description": "Grilled sourdough with basil.",
        "category": "Sides",
        "price": 12950,
        "vegetarian": True,
        "photo_base64": b64encode(photo.getvalue()).decode("ascii"),
        "request_id": "37a299b5dbd24b45ae84ee5beb5bc37a",
    }
    own_menu = f"{P}/admin/shops/ember-pizza/products"
    other_menu = f"{P}/admin/shops/chaat-club/products"
    with (
        admin("ember-pizza@tiffinlane.test", "test-shop-pass") as shop,
        admin("chaat-club@tiffinlane.test", "test-shop-pass") as other,
    ):
        assert customer.post(own_menu, json=attributes).status_code == 403
        assert shop.post(other_menu, json=attributes).status_code == 404
        assert (
            shop.post(own_menu, json=attributes | {"photo_base64": "aGVsbG8="}).status_code == 422
        )
        response = shop.post(own_menu, json=attributes)
        assert response.status_code == 201
        dish = response.json()
        assert shop.post(own_menu, json=attributes).json() == dish
        assert other.post(other_menu, json=attributes).status_code == 409
        dish_path = f"{P}/admin/products/{dish['id']}"
        public_menu = f"{P}/shops/ember-pizza"
        assert dish in customer.get(public_menu).json()["products"]
        image = customer.get(dish["photo_url"])
        assert image.headers["content-type"] == "image/webp"
        assert Image.open(BytesIO(image.content)).size == (20, 16)
        assert other.patch(dish_path, json={"price": 1}).status_code == 404
        assert other.delete(dish_path).status_code == 404

        changes = {"name": "Tomato toast", "description": "With roasted tomato.", "price": 14925}
        updated = shop.patch(dish_path, json=changes | {"photo_base64": None}).json()
        assert updated == dish | changes | {"photo_url": None}
        assert customer.get(dish["photo_url"]).status_code == 404
        assert customer.get(f"{P}/search", params={"q": "Tomato toast"}).json()["products"] == [
            updated
        ]
        cart = customer.post(f"{P}/cart/items", json={"product_id": dish["id"]}).json()
        line = cart["groups"][0]["items"][0]
        paid = customer.post(
            f"{P}/checkout/upi",
            json={
                "key": "menu-removal-history-test",
                "expected_total": cart["total"],
            },
        )
        assert paid.status_code == 201
        assert customer.post(f"{P}/cart/items", json={"product_id": dish["id"]}).status_code == 200
        assert shop.delete(dish_path).status_code == 200
        assert customer.post(f"{P}/cart/items", json={"product_id": dish["id"]}).status_code == 409
        assert updated not in customer.get(public_menu).json()["products"]
        assert not customer.get(f"{P}/search", params={"q": "Tomato toast"}).json()["products"]
        assert updated not in shop.get(f"{P}/admin/dashboard").json()["products"]
        stale_cart = customer.get(f"{P}/cart").json()
        stale_line = stale_cart["groups"][0]["items"][0]
        assert not stale_cart["ready"] and not stale_line["available"]
        assert (
            customer.patch(f"{P}/cart/items/{stale_line['id']}", json={"quantity": 0}).json()[
                "count"
            ]
            == 0
        )
        order = customer.get(f"{P}/orders/{paid.json()['id']}").json()
        assert order["shops"][0]["items"] == [line]

        assert shop.delete(f"{P}/admin/products/ember-pizza-1").status_code == 200
        seed()
        products = customer.get(public_menu).json()["products"]
        assert all(product["id"] not in {dish["id"], "ember-pizza-1"} for product in products)


def test_shop_checkout_scope_and_collection(customer):
    selected = {
        "product_id": "ember-pizza-1",
        "quantity": 2,
        "options": ["large"],
        "note": "Slice into quarters",
    }
    assert customer.post(f"{P}/cart/items", json=selected).status_code == 200
    cart = customer.post(f"{P}/cart/items", json={"product_id": "chaat-club-1"}).json()
    assert cart["count"] == 3
    assert len(cart["groups"]) == 2
    assert cart["discount"] > 0
    checkout = {"key": "verify-shop-order-01", "shop_id": "ember-pizza", "expected_total": 100}
    assert customer.post(f"{P}/checkout/upi", json=checkout).status_code == 409

    groups = {group["shop"]["id"]: group for group in cart["groups"]}
    checkout["expected_total"] = groups["ember-pizza"]["total"]
    response = customer.post(f"{P}/checkout/upi", json=checkout)
    assert response.status_code == 201
    order = response.json()
    assert len(order["pickup_code"]) == 4 and order["pickup_code"].isascii() and order["pickup_code"].isdigit()
    with SessionLocal() as db:
        assert db.get(Order, order["id"]).pickup_code == order["pickup_code"]
    assert [ticket["shop_id"] for ticket in order["shops"]] == ["ember-pizza"]
    assert customer.post(f"{P}/checkout/upi", json=checkout).json()["id"] == order["id"]
    assert customer.get(f"{P}/cart").json()["groups"] == [groups["chaat-club"]]
    chaat_checkout = checkout | {"shop_id": "chaat-club", "expected_total": groups["chaat-club"]["total"]}
    chaat_order = customer.post(f"{P}/checkout/upi", json=chaat_checkout).json()
    assert chaat_order["id"] != order["id"]
    assert customer.get(f"{P}/cart").json()["count"] == 0

    with admin("ember-pizza@tiffinlane.test", "test-shop-pass") as shop:
        current = shop.get(f"{P}/admin/dashboard").json()
        assert len(current["orders"]) == 1
        ticket = current["orders"][0]
        other_ticket = chaat_order["shops"][0]
        assert (
            shop.patch(
                f"{P}/admin/orders/{other_ticket['id']}", json={"status": "accepted"}
            ).status_code
            == 404
        )
        path = f"{P}/admin/orders/{ticket['id']}"
        assert shop.patch(path, json={"status": "ready"}).status_code == 409
        assert (
            shop.patch(f"{P}/admin/products/chaat-club-1", json={"available": False}).status_code
            == 404
        )
        assert shop.patch(path, json={"status": "preparing"}).status_code == 422
        assert shop.post(f"{path}/confirm-upi").json()["payment_status"] == "confirmed"
        assert shop.post(f"{path}/confirm-upi", json={}).status_code == 200
        for status in ("accepted", "ready"):
            assert shop.patch(path, json={"status": status}).json()["status"] == status
        for invalid in ("123", "123456", "abcd", "१२३४"):
            assert shop.patch(path, json={"status": "completed", "pickup_code": invalid}).status_code == 422
        wrong_code = "0000" if order["pickup_code"] != "0000" else "1111"
        assert (
            shop.patch(path, json={"status": "completed", "pickup_code": wrong_code}).status_code
            == 422
        )
        assert (
            shop.patch(
                path, json={"status": "completed", "pickup_code": order["pickup_code"]}
            ).status_code
            == 200
        )

    detail = customer.get(f"{P}/orders/{order['id']}").json()
    assert detail["shops"][0]["status"] == "completed"
    assert customer.get(f"{P}/orders/{chaat_order['id']}").json()["shops"][0]["status"] == "received"

    # An open ticket from the previous workflow is shown as accepted in every view.
    with SessionLocal() as db:
        db.get(ShopOrder, other_ticket["id"]).status = "preparing"
        db.commit()
    assert customer.get(f"{P}/orders/{chaat_order['id']}").json()["shops"][0]["status"] == "accepted"
    with (
        admin("chaat-club@tiffinlane.test", "test-shop-pass") as shop,
        admin("super@tiffinlane.test", "test-admin-pass") as super_admin,
    ):
        for staff in (shop, super_admin):
            dashboard = staff.get(f"{P}/admin/dashboard").json()
            row = next(ticket for ticket in dashboard["orders"] if ticket["id"] == other_ticket["id"])
            assert row["status"] == "accepted"
            recent = staff.get(f"{P}/admin/analytics", params={"period": "all"}).json()["recent"]
            assert next(ticket for ticket in recent if ticket["id"] == other_ticket["id"])["status"] == "accepted"
        path = f"{P}/admin/orders/{other_ticket['id']}"
        assert super_admin.post(f"{path}/confirm-upi").json()["payment_status"] == "confirmed"
        assert super_admin.patch(path, json={"status": "ready"}).json()["status"] == "ready"
        collected = super_admin.patch(path, json={"status": "completed", "pickup_code": chaat_order["pickup_code"]})
        assert collected.json()["status"] == "completed"


def test_legacy_collection_code_and_shared_attempt_limit(customer):
    cart = customer.post(f"{P}/cart/items", json={"product_id": "ember-pizza-1"}).json()
    order = customer.post(f"{P}/checkout/shops/ember-pizza", json={
        "key": "legacy-collection-test", "method": "cash", "expected_total": cart["total"],
    }).json()
    path = f"{P}/admin/orders/{order['shops'][0]['id']}"
    with SessionLocal() as db:
        db.get(Order, order["id"]).pickup_code = "120042"
        db.commit()
    assert customer.get(f"{P}/orders/{order['id']}").json()["pickup_code"] == "0042"
    assert customer.get(f"{P}/orders").json()[0]["pickup_code"] == "0042"

    with (
        admin("ember-pizza@tiffinlane.test", "test-shop-pass") as shop,
        admin("super@tiffinlane.test", "test-admin-pass") as owner,
    ):
        for status in ("accepted", "ready"):
            assert shop.patch(path, json={"status": status}).status_code == 200
        # Neither staff account can bypass the limit by switching roles.
        for staff in (shop, owner, shop, owner):
            assert staff.patch(path, json={"status": "completed", "pickup_code": "9999"}).status_code == 422
        assert owner.patch(path, json={"status": "completed", "pickup_code": "0042"}).status_code == 200

        cart = customer.post(f"{P}/cart/items", json={"product_id": "ember-pizza-1"}).json()
        second = customer.post(f"{P}/checkout/shops/ember-pizza", json={
            "key": "limited-collection-test", "method": "cash", "expected_total": cart["total"],
        }).json()
        other_path = f"{P}/admin/orders/{second['shops'][0]['id']}"
        for status in ("accepted", "ready"):
            assert shop.patch(other_path, json={"status": status}).status_code == 200
        wrong = "0000" if second["pickup_code"] != "0000" else "1111"
        for staff in (shop, owner, shop, owner, shop):
            assert staff.patch(other_path, json={"status": "completed", "pickup_code": wrong}).status_code == 422
        assert owner.patch(other_path, json={"status": "completed", "pickup_code": second["pickup_code"]}).status_code == 429
        assert customer.get(f"{P}/orders/{second['id']}").json()["shops"][0]["status"] == "ready"


def test_preset_draft_publish_schedule_restore_access(customer):
    for _, primary, secondary, accent, background, foreground, _ in PALETTES.values():
        validate_tokens(preset_tokens(primary, secondary, accent, background, foreground))
    assert customer.get(f"{P}/admin/themes").status_code == 403
    with admin("super@tiffinlane.test", "test-admin-pass") as owner:
        default = owner.get(f"{P}/storefront").json()["theme"]
        presets = owner.get(f"{P}/admin/themes").json()
        assert presets["wallpaper_palettes"]
        diwali = next(theme for theme in presets["themes"] if theme["id"] == "diwali")
        assert diwali["tokens"]["wallpaper"] == "diwali"
        assert diwali["tokens"]["primary"] == "#BE0407"
        tokens = {
            key: val for key, val in default["tokens"].items() if not key.endswith("-foreground")
        }
        response = owner.post(
            f"{P}/admin/themes",
            json={"name": "Festival Night", "tokens": tokens | {"wallpaper": "holi"}, "decoration": "diya"},
        )
        assert response.status_code == 201
        draft = response.json()
        assert draft["state"] == "draft"
        assert draft["tokens"]["wallpaper"] == "holi"
        assert owner.get(f"{P}/storefront").json()["theme"]["id"] == "default"
        now = datetime.now(UTC)
        future = owner.post(
            f"{P}/admin/theme-schedules",
            json={
                "theme_id": draft["id"],
                "starts_at": (now + timedelta(days=1)).isoformat(),
                "ends_at": (now + timedelta(days=2)).isoformat(),
            },
        )
        assert future.status_code == 201
        draft_state = owner.get(f"{P}/admin/themes").json()
        assert draft_state["published_id"] == draft_state["active_id"] == "default"
        assert next(row for row in draft_state["themes"] if row["id"] == draft["id"])["state"] == "draft"
        assert owner.delete(f"{P}/admin/theme-schedules/{future.json()['id']}").status_code == 200
        bad_tokens = tokens | {"foreground": tokens["background"]}
        assert (
            owner.post(
                f"{P}/admin/themes", json={"name": "Unreadable", "tokens": bad_tokens}
            ).status_code
            == 422
        )
        assert owner.post(f"{P}/admin/themes/{draft['id']}/publish").status_code == 200
        published = owner.get(f"{P}/storefront").json()["theme"]
        assert published["name"] == "Festival Night" and published["tokens"]["wallpaper"] == "holi"
        assert owner.post(f"{P}/admin/themes", json={
            "name": "Unrecognised wallpaper", "tokens": tokens | {"wallpaper": "unknown"},
        }).status_code == 422

        schedule = owner.post(
            f"{P}/admin/theme-schedules",
            json={
                "theme_id": "diwali",
                "starts_at": (now - timedelta(minutes=1)).isoformat(),
                "ends_at": (now + timedelta(minutes=5)).isoformat(),
            },
        )
        assert schedule.status_code == 201
        assert owner.get(f"{P}/storefront").json()["theme"]["id"] == "diwali"
        assert owner.delete(f"{P}/admin/theme-schedules/{schedule.json()['id']}").status_code == 200
        assert owner.get(f"{P}/storefront").json()["theme"]["id"] == draft["id"]
        assert owner.post(f"{P}/admin/themes/default/restore").status_code == 200
        assert owner.get(f"{P}/storefront").json()["theme"]["id"] == "default"


def test_catalog_search_and_origin_checks(customer):
    response = customer.get(f"{P}/storefront")
    assert len(response.json()["shops"]) == 6
    search = customer.get(f"{P}/search", params={"q": "hakka", "veg": True})
    assert any(item["shop_id"] == "wok-alley" for item in search.json()["products"])
    cross_site_action = customer.post(
        f"{P}/cart/items",
        headers={"Origin": "https://other.example"},
        json={"product_id": "ember-pizza-2"},
    )
    assert cross_site_action.status_code == 403
    assert customer.get(f"{P}/cart").json()["count"] == 0


def test_all_menu_items_are_vegetarian_even_for_legacy_clients(customer):
    from app.models import Product
    from sqlalchemy.exc import IntegrityError
    import pytest

    fields = {"name": "Vegetarian policy test", "description": "Fresh vegetarian dish", "category": "Sides", "price": 5000}
    path = f"{P}/admin/shops/ember-pizza/products"
    with admin("ember-pizza@tiffinlane.test", "test-shop-pass") as vendor, admin("super@tiffinlane.test", "test-admin-pass") as superadmin:
        for staff, body in [(vendor, fields), (superadmin, fields | {"vegetarian": False})]:
            result = staff.post(path, json=body)
            assert result.status_code == 201, result.text
            dish = result.json()
            assert "Vegetarian" in dish["dietary"]
            edited = staff.patch(f"{P}/admin/products/{dish['id']}", json={"vegetarian": False})
            assert edited.status_code == 200 and "Vegetarian" in edited.json()["dietary"]
            with SessionLocal() as db:
                product = db.get(Product, dish["id"])
                assert "Vegetarian" in product.dietary
                product.dietary = []
                with pytest.raises(IntegrityError):
                    db.flush()
                db.rollback()
        menu = customer.get(f"{P}/shops/ember-pizza").json()["products"]
        assert menu and all("Vegetarian" in item["dietary"] for item in menu)
        assert customer.get(f"{P}/search?q=Vegetarian+policy+test").json() == customer.get(f"{P}/search?q=Vegetarian+policy+test&veg=true").json()


def test_cart_delta_updates_are_locked_and_scoped_to_cart(customer):
    from concurrent.futures import ThreadPoolExecutor
    item_path = f"{P}/cart/items"
    body = {"product_id": "ember-pizza-1"}
    initial = customer.post(item_path, json=body).json()
    line_id = initial["groups"][0]["items"][0]["id"]
    path = f"{item_path}/{line_id}"
    with TestClient(app, base_url="https://testserver") as other:
        assert other.patch(path, json={"delta": -1}).status_code == 404
    for invalid in ({"delta": 1}, {"delta": -21}, {"quantity": 1, "delta": -1}, {}):
        assert customer.patch(path, json=invalid).status_code == 422
    def operation(index):
        if index < 8:
            return customer.post(item_path, json=body).status_code
        return customer.patch(path, json={"delta": -1}).status_code
    # Start with enough items that a decrement never removes the line mid-test.
    assert customer.patch(path, json={"quantity": 5}).status_code == 200
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert list(pool.map(operation, range(12))) == [200] * 12
    assert customer.get(f"{P}/cart").json()["count"] == 9
    assert customer.patch(path, json={"delta": -20}).json()["count"] == 0
