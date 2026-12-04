"""Loads the deterministic seed dataset (``app.seed.data``) into an empty database."""

import logging
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.permissions import PERMISSION_DESCRIPTIONS, ROLE_DEFINITIONS
from app.core.pricing import calculate_totals, money
from app.core.security import hash_password
from app.core.text import slugify
from app.models import (
    Address,
    AuditLog,
    Cart,
    CartItem,
    Category,
    Inventory,
    Notification,
    Order,
    OrderItem,
    Payment,
    Permission,
    Product,
    ReturnRequest,
    Review,
    Role,
    User,
    UserCredential,
)
from app.models.enums import NotificationType, OrderStatus
from app.seed import data
from app.services.settings_service import default_setting_rows

logger = logging.getLogger("qa_playground.seed")

WAREHOUSE_PREFIX = {
    "AUD": "A",
    "WEA": "A",
    "ELE": "B",
    "HOM": "C",
    "SPO": "D",
    "CLO": "E",
    "ACC": "F",
    "BOO": "G",
}


def is_database_seeded(db: Session) -> bool:
    return bool(db.scalar(select(func.count()).select_from(User)))


def seed_database(db: Session) -> dict[str, int]:
    """Insert all seed data in one transaction. The database must be empty."""
    if is_database_seeded(db):
        raise RuntimeError("Database already contains data; use reset-db to start from scratch.")

    settings = get_settings()
    base = data.BASE_DATE

    # --- Settings, permissions and roles -------------------------------------
    db.add_all(default_setting_rows())

    permissions = {
        code: Permission(code=code, description=desc) for code, desc in PERMISSION_DESCRIPTIONS.items()
    }
    db.add_all(permissions.values())
    roles: dict[str, Role] = {}
    for name, (description, codes) in ROLE_DEFINITIONS.items():
        roles[name] = Role(
            name=name, description=description, is_system=True, permissions=[permissions[c] for c in codes]
        )
    db.add_all(roles.values())

    # --- Catalogue ----------------------------------------------------------
    categories: dict[str, Category] = {}
    for index, cat in enumerate(data.CATEGORIES):
        categories[cat.slug] = Category(
            name=cat.name,
            slug=cat.slug,
            description=cat.description,
            parent=categories.get(cat.parent) if cat.parent else None,
            display_order=index,
            created_at=base - timedelta(days=90),
            updated_at=base - timedelta(days=90),
        )
    db.add_all(categories.values())

    products: dict[str, Product] = {}
    for index, item in enumerate(data.PRODUCTS):
        created = base - timedelta(days=60) + timedelta(days=index)
        product = Product(
            sku=item.sku,
            name=item.name,
            slug=f"{slugify(item.name)[:200]}-{item.sku.lower()}",
            description=item.description,
            brand=item.brand,
            price=data.price(item.price),
            compare_at_price=data.price(item.compare_at_price) if item.compare_at_price else None,
            is_active=item.is_active,
            is_featured=item.is_featured,
            categories=[categories[slug] for slug in item.categories],
            created_at=created,
            updated_at=created,
        )
        product.inventory = Inventory(
            quantity_available=item.stock,
            low_stock_threshold=item.low_stock_threshold,
            warehouse_location=f"WH-{WAREHOUSE_PREFIX[item.sku[:3]]}-{index + 1:02d}",
            updated_at=created,
        )
        products[item.sku] = product
    db.add_all(products.values())

    # --- Users and addresses ------------------------------------------------
    # Hash each distinct password once: bcrypt is deliberately slow.
    password_hashes = {
        "demo": hash_password(settings.demo_user_password.get_secret_value()),
        "admin": hash_password(settings.admin_password.get_secret_value()),
    }
    users: dict[str, User] = {}
    for index, seed in enumerate(data.USERS):
        joined = base - timedelta(days=30) + timedelta(hours=index * 7)
        user = User(
            username=seed.username,
            email=seed.email.lower(),
            first_name=seed.first_name,
            last_name=seed.last_name,
            phone=seed.phone,
            persona=seed.persona,
            is_active=seed.is_active,
            is_locked=seed.is_locked,
            locked_reason=seed.locked_reason,
            roles=[roles[r] for r in seed.roles],
            created_at=joined,
            updated_at=joined,
        )
        user.credential = UserCredential(
            password_hash=password_hashes[seed.password], password_changed_at=joined
        )
        for addr_index, addr in enumerate(data.ADDRESSES.get(seed.username, [])):
            user.addresses.append(
                Address(
                    label=addr.label,
                    full_name=f"{seed.first_name} {seed.last_name}",
                    line1=addr.line1,
                    line2=addr.line2,
                    city=addr.city,
                    state=addr.state,
                    postal_code=addr.postal_code,
                    country=addr.country,
                    phone=seed.phone,
                    is_default=addr_index == 0,
                    delivery_instructions=addr.delivery_instructions,
                    created_at=joined,
                    updated_at=joined,
                )
            )
        users[seed.username] = user
    db.add_all(users.values())
    db.flush()  # assigns ids to users, addresses, products and roles

    for index, seed in enumerate(data.USERS):
        joined = base - timedelta(days=30) + timedelta(hours=index * 7)
        db.add(
            Notification(
                user_id=users[seed.username].id,
                type=NotificationType.ACCOUNT,
                title="Welcome to QA Playground Store",
                message=f"Hi {seed.first_name}, your account is ready. Happy shopping and happy testing!",
                link="/account",
                is_read=True,
                read_at=joined + timedelta(hours=1),
                created_at=joined,
            )
        )

    # --- Orders, payments and notifications ---------------------------------
    orders: dict[tuple[str, int], Order] = {}
    for payment_index, seed in enumerate(sorted(data.ORDERS, key=lambda o: o.day), start=1):
        user = users[seed.username]
        address = user.addresses[seed.address_index]
        placed = base + timedelta(days=seed.day, hours=(payment_index * 3) % 10)
        order = Order(
            user_id=user.id,
            status=seed.status,
            shipping_address_id=address.id,
            ship_full_name=address.full_name,
            ship_line1=address.line1,
            ship_line2=address.line2,
            ship_city=address.city,
            ship_state=address.state,
            ship_postal_code=address.postal_code,
            ship_country=address.country,
            ship_phone=address.phone,
            notes=seed.notes,
            placed_at=placed,
            created_at=placed,
            updated_at=placed,
        )
        subtotal = Decimal("0")
        for item_seed in seed.items:
            product = products[item_seed.sku]
            unit = data.price(item_seed.unit_price) if item_seed.unit_price else product.price
            line_total = money(unit * item_seed.quantity)
            subtotal += line_total
            order.items.append(
                OrderItem(
                    product_id=product.id,
                    product_name=product.name,
                    sku=product.sku,
                    unit_price=unit,
                    quantity=item_seed.quantity,
                    line_total=line_total,
                )
            )
        totals = calculate_totals(subtotal)
        order.subtotal = totals.subtotal
        order.discount_total = totals.discount_total
        order.shipping_total = totals.shipping_total
        order.tax_total = totals.tax_total
        order.grand_total = totals.grand_total

        if seed.status in {OrderStatus.SHIPPED, OrderStatus.DELIVERED, OrderStatus.REFUNDED}:
            order.shipped_at = placed + timedelta(days=2)
        if seed.status in {OrderStatus.DELIVERED, OrderStatus.REFUNDED}:
            order.delivered_at = placed + timedelta(days=5)
        if seed.status == OrderStatus.CANCELLED:
            order.cancelled_at = placed + timedelta(hours=6)
            order.cancel_reason = seed.cancel_reason
        order.updated_at = order.delivered_at or order.shipped_at or order.cancelled_at or placed

        order.payments.append(
            Payment(
                amount=totals.grand_total,
                method=seed.payment_method,
                status=seed.payment_status,
                provider_reference=f"PAY-SEED-{payment_index:04d}",
                card_brand=data.CARD_BRANDS.get(seed.card_last4) if seed.card_last4 else None,
                card_last4=seed.card_last4,
                failure_reason=seed.failure_reason,
                processed_at=placed if seed.payment_status != "pending" else None,
                created_at=placed,
                updated_at=placed,
            )
        )
        db.add(order)
        db.flush()  # assigns the sequential order number
        orders[(seed.username, seed.day)] = order
        _order_notifications(db, order, seed.day)

    # --- Reviews ------------------------------------------------------------
    for index, seed in enumerate(data.REVIEWS):
        user = users[seed.username]
        product = products[seed.sku]
        order = next(
            o
            for (username, _), o in orders.items()
            if username == seed.username and any(i.sku == seed.sku for i in o.items)
        )
        written = (order.delivered_at or order.placed_at) + timedelta(days=3 + index % 4)
        db.add(
            Review(
                product_id=product.id,
                user_id=user.id,
                order_id=order.id,
                rating=seed.rating,
                title=seed.title,
                body=seed.body,
                status=seed.status,
                is_verified_purchase=True,
                created_at=written,
                updated_at=written,
            )
        )

    # --- Return requests ----------------------------------------------------
    for seed in data.RETURNS:
        order = orders[(seed.username, seed.order_day)]
        item = next(i for i in order.items if i.sku == seed.sku)
        requested = (order.delivered_at or order.placed_at) + timedelta(days=4)
        resolved = requested + timedelta(days=3) if seed.status != "requested" else None
        refund = None
        if seed.status == "refunded":
            refund = order.grand_total if seed.refund_full_order else item.line_total
        db.add(
            ReturnRequest(
                order_id=order.id,
                order_item_id=item.id,
                user_id=order.user_id,
                quantity=seed.quantity,
                reason=seed.reason,
                status=seed.status,
                comment=seed.comment,
                resolution_note=seed.resolution_note,
                refund_amount=refund,
                resolved_at=resolved,
                created_at=requested,
                updated_at=resolved or requested,
            )
        )
        db.add(
            Notification(
                user_id=order.user_id,
                type=NotificationType.RETURN,
                title=f"Return request for order {order.order_number}",
                message=f"Your return request for {item.product_name} is {seed.status}.",
                link=f"/orders/{order.id}",
                is_read=seed.status != "requested",
                read_at=resolved,
                created_at=resolved or requested,
            )
        )

    # --- Carts --------------------------------------------------------------
    for cart_seed in data.CARTS:
        cart = Cart(
            user_id=users[cart_seed.username].id,
            created_at=base + timedelta(days=335),
            updated_at=base + timedelta(days=335),
        )
        for sku, quantity in cart_seed.items:
            cart.items.append(
                CartItem(
                    product_id=products[sku].id,
                    quantity=quantity,
                    created_at=cart.created_at,
                    updated_at=cart.created_at,
                )
            )
        db.add(cart)

    counts = {
        "users": len(users),
        "categories": len(categories),
        "products": len(products),
        "orders": len(orders),
        "reviews": len(data.REVIEWS),
        "return_requests": len(data.RETURNS),
    }
    db.add(
        AuditLog(
            actor_username="system",
            action="system.database_seeded",
            entity_type="database",
            entity_id="seed",
            details=counts,
            created_at=base - timedelta(days=90),
        )
    )
    db.commit()
    logger.info("Database seeded", extra={"counts": counts})
    return counts


def _order_notifications(db: Session, order: Order, day: int) -> None:
    """Notifications that mirror the order's lifecycle; older ones are already read."""
    is_old = day < 300
    events: list[tuple[str, str, str]] = [
        (
            NotificationType.ORDER,
            f"Order {order.order_number} placed",
            f"Thank you! We received your order totalling ${order.grand_total}.",
        ),
    ]
    if order.status == OrderStatus.PAYMENT_FAILED:
        events.append(
            (
                NotificationType.PAYMENT,
                f"Payment failed for {order.order_number}",
                "Your payment was declined. Please try a different payment method.",
            )
        )
    if order.shipped_at:
        events.append(
            (NotificationType.ORDER, f"Order {order.order_number} shipped", "Your order is on its way.")
        )
    if order.delivered_at:
        events.append(
            (
                NotificationType.ORDER,
                f"Order {order.order_number} delivered",
                "Your order was delivered. Enjoy, and consider leaving a review!",
            )
        )
    if order.cancelled_at:
        events.append(
            (
                NotificationType.ORDER,
                f"Order {order.order_number} cancelled",
                "Your order was cancelled and any payment has been refunded.",
            )
        )
    for offset, (kind, title, message) in enumerate(events):
        created = order.placed_at + timedelta(days=offset * 2)
        db.add(
            Notification(
                user_id=order.user_id,
                type=kind,
                title=title,
                message=message,
                link=f"/orders/{order.id}",
                is_read=is_old,
                read_at=created + timedelta(hours=2) if is_old else None,
                created_at=created,
            )
        )
