"""Sample catalog used only by the isolated database tests."""

from sqlalchemy import select

from app.db import SessionLocal
from app.models import Craving, Offer, Product, Shop, User
from app.security import password_hash
from app.seed import seed


TEST_SHOP_PASSWORD = "test-shop-pass"


SHOPS = [
    (
        "ember-pizza",
        "Ember & Crust",
        "Pizza",
        "Hand-stretched pizzas baked with bubbling cheese and a crisp edge.",
        "A01",
        "pizza",
        [
            ("Smoked Paneer Pizza", "Smoky paneer, bell peppers and mozzarella.", 289),
            (
                "Garden Margherita",
                "San Marzano-style tomato, basil and mozzarella.",
                239,
            ),
            (
                "Chilli Corn Pizza",
                "Sweet corn, green chilli and house cheese blend.",
                259,
            ),
            ("Double Cheese Pizza", "Mozzarella and a generous cheddar finish.", 279),
            ("Roasted Veg Pizza", "Roasted vegetables, tomato and mozzarella.", 299),
            ("Garlic Knots", "Soft dough knots brushed with garlic butter.", 119),
            ("Masala Potato Wedges", "Crisp potato wedges with chilli and cumin.", 109),
            ("Basil Lime Soda", "Fresh lime, basil and sparkling soda.", 89),
        ],
    ),
    (
        "chaat-club",
        "The Chaat Club",
        "Chaat",
        "Crunchy, tangy and sweet street food made to order.",
        "A02",
        "chaat",
        [
            (
                "Dahi Papdi Chaat",
                "Crisp papdi, chilled yogurt and tamarind chutney.",
                129,
            ),
            ("Aloo Tikki Chaat", "Golden potato patties with mint and tamarind.", 139),
            ("Sev Puri", "Crisp puris topped with potato, chutneys and sev.", 99),
            ("Pani Puri", "Six puris with potato filling and spiced water.", 79),
            ("Raj Kachori", "A crisp shell filled with chutneys and yogurt.", 159),
            ("Bhel Puri", "Puffed rice, sev, tamarind and coriander.", 109),
            ("Masala Chaas", "Chilled buttermilk with roasted cumin.", 59),
            ("Sweet Lassi", "A cold, creamy yogurt drink.", 89),
        ],
    ),
    (
        "wok-alley",
        "Wok Alley",
        "Chinese",
        "Indo-Chinese bowls, noodles and sides tossed to order.",
        "A03",
        "noodles",
        [
            (
                "Street-Style Hakka Noodles",
                "Wok-tossed noodles, cabbage and spring onions.",
                179,
            ),
            ("Chilli Paneer Bowl", "Crisp paneer with peppers and steamed rice.", 219),
            ("Veg Fried Rice", "Wok-tossed rice with crunchy vegetables.", 159),
            ("Schezwan Noodles", "Hot chilli sauce and shredded vegetables.", 189),
            ("Veg Manchurian", "Vegetable fritters in a tangy soy sauce.", 169),
            (
                "Chilli Garlic Potatoes",
                "Crisp potato batons tossed in chilli and garlic.",
                129,
            ),
            ("Veg Spring Rolls", "Crisp rolls served with a sweet chilli dip.", 119),
            ("Iced Lemon Tea", "Black tea with fresh lemon and ice.", 79),
        ],
    ),
    (
        "stack-house",
        "Stack House",
        "Burgers",
        "Toasted buns, crisp fillings and fries for sharing.",
        "B01",
        "burger",
        [
            (
                "Crispy Aloo Burger",
                "Golden potato patty, lettuce and house sauce.",
                149,
            ),
            (
                "Tandoori Paneer Burger",
                "Spiced paneer patty, slaw and mint sauce.",
                189,
            ),
            ("Smoky Bean Burger", "Bean patty with pickles and smoky sauce.", 189),
            ("Cheese Corn Burger", "A crisp corn and cheese patty.", 179),
            (
                "Loaded Peri Peri Fries",
                "Fries, peri peri seasoning and cheese sauce.",
                129,
            ),
            ("Classic Fries", "Thin-cut salted potato fries.", 89),
            ("Cheesy Jalapeño Bites", "Warm cheese bites with a hint of chilli.", 129),
            ("Cold Coffee", "Chilled coffee and creamy milk.", 119),
        ],
    ),
    (
        "curry-corner",
        "Curry Corner",
        "Indian",
        "Comforting Indian meals, rice bowls and tandoor breads.",
        "B02",
        "curry",
        [
            (
                "Paneer Tikka Bowl",
                "Charred paneer with cumin rice and mint chutney.",
                249,
            ),
            ("Dal Tadka Bowl", "Yellow dal with cumin, rice and coriander.", 169),
            ("Chole Rice Bowl", "Slow-cooked chickpeas and basmati rice.", 179),
            ("Veg Biryani", "Fragrant rice and vegetables with raita.", 209),
            ("Kadai Paneer", "Paneer with peppers and tomato masala.", 239),
            ("Butter Naan", "Tandoor-baked flatbread brushed with butter.", 59),
            ("Jeera Rice", "Basmati rice tempered with cumin.", 99),
            ("Kesar Lassi", "Yogurt, saffron and cardamom.", 99),
        ],
    ),
    (
        "sugar-spoon",
        "Sugar & Spoon",
        "Desserts",
        "Small-batch desserts and chilled drinks.",
        "B03",
        "dessert",
        [
            ("Gulab Jamun", "Two warm dumplings in cardamom syrup.", 89),
            ("Chocolate Brownie", "Dark chocolate brownie with a fudgy centre.", 129),
            ("Mango Kulfi", "Creamy mango kulfi with pistachio.", 119),
            ("Rose Falooda", "Rose syrup, basil seeds and vanilla ice cream.", 159),
            ("Vanilla Sundae", "Vanilla ice cream with chocolate sauce.", 129),
            ("Salted Caramel Shake", "Milkshake with salted caramel.", 159),
            ("Iced Mocha", "Espresso, chocolate and chilled milk.", 139),
            ("Fresh Lime Soda", "Sparkling lime with a sweet or salted finish.", 79),
        ],
    ),
]


def seed_catalog() -> None:
    seed()
    with SessionLocal() as db:
        for key, name, cuisine, description, stall, photo, products in SHOPS:
            if db.get(Shop, key) is None:
                db.add(
                    Shop(
                        id=key,
                        name=name,
                        cuisine=cuisine,
                        description=description,
                        stall=stall,
                        photo=photo,
                        upi_id=f"{key}@banktest",
                    )
                )
                db.flush()
            email = f"{key}@tiffinlane.test"
            if not db.scalar(select(User).where(User.email == email)):
                db.add(
                    User(
                        role="shop_admin",
                        email=email,
                        password_hash=password_hash(TEST_SHOP_PASSWORD),
                        shop_id=key,
                    )
                )
            for index, (title, description, price) in enumerate(products):
                product_id = f"{key}-{index + 1}"
                if db.get(Product, product_id) is not None:
                    continue
                category = "Drinks" if index == 7 else "Sides" if index >= 5 else "Signatures"
                if photo == "pizza":
                    category = "Pizzas" if index < 5 else category
                options = (
                    [{"id": "large", "name": "Make it large", "price": 9000}]
                    if photo == "pizza" and index < 5
                    else []
                )
                db.add(
                    Product(
                        id=product_id,
                        shop_id=key,
                        name=title,
                        description=description,
                        price=price * 100,
                        category=category,
                        dietary=["Vegetarian"] if title != "Chocolate Brownie" else [],
                        options=options,
                        photo=photo,
                    )
                )
        for shop_id, title, percent, minimum in (
            ("ember-pizza", "10% off pizza night", 10, 499),
            ("chaat-club", "20% off chaat favourites", 20, 249),
            ("wok-alley", "15% off Wok Alley", 15, 399),
        ):
            offer_id = f"{shop_id}-deal"
            if db.get(Offer, offer_id) is None:
                db.add(
                    Offer(
                        id=offer_id,
                        shop_id=shop_id,
                        title=title,
                        description=f"Automatically applied to this stall’s subtotal when you spend ₹{minimum}.",
                        percent=percent,
                        minimum=minimum * 100,
                    )
                )
        if db.scalar(select(Craving.id).limit(1)) is None:
            for index, (cid, cname, min_rupees, photo_key) in enumerate(
                (
                    ("craving-pizzas", "Pizzas", 239, "pizza"),
                    ("craving-burgers", "Burgers", 149, "burger"),
                    ("craving-chaat", "Chaat", 79, "chaat"),
                    ("craving-indian", "Thali", 169, "curry"),
                    ("craving-noodles", "Noodles", 159, "noodles"),
                    ("craving-desserts", "Desserts", 89, "dessert"),
                )
            ):
                db.add(
                    Craving(
                        id=cid,
                        name=cname,
                        min_price=min_rupees * 100,
                        sort_order=index + 1,
                        photo=photo_key,
                    )
                )
        db.commit()
