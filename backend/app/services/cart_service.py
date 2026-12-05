"""Shopping cart rules.

* Prices are never taken from the client: line totals use the current product price.
* A cart line may not exceed the available stock or ``store.max_quantity_per_item``.
* Stock is only reserved at checkout, so the cart re-validates availability on every read.
"""

from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.errors import AppError, ConflictError, NotFoundError
from app.core.pricing import calculate_totals, money
from app.models import Cart, CartItem, Product, User
from app.models.enums import CartStatus, Persona
from app.schemas.order import CartItemAdd, CartLine, CartOut, CartProduct, Totals
from app.services import behaviour_service
from app.services.settings_service import get_setting

DEFECT_TAX_RATE = Decimal("0.18")  # used only by the cart_tax_miscalculated training defect


def get_active_cart(db: Session, user: User, *, create: bool = False, lock: bool = False) -> Cart | None:
    stmt = (
        select(Cart)
        .where(Cart.user_id == user.id, Cart.status == CartStatus.ACTIVE)
        .options(selectinload(Cart.items).selectinload(CartItem.product).selectinload(Product.inventory))
    )
    if lock:
        stmt = stmt.with_for_update(of=Cart).execution_options(populate_existing=True)
    cart = db.scalar(stmt)
    if cart is None and create:
        cart = Cart(user_id=user.id, status=CartStatus.ACTIVE)
        db.add(cart)
        try:
            db.flush()
        except IntegrityError:  # created concurrently by another request
            db.rollback()
            cart = db.scalar(stmt)
    return cart


def _line_issue(item: CartItem) -> str | None:
    product = item.product
    if not product.is_active:
        return "PRODUCT_UNAVAILABLE"
    available = product.inventory.quantity_available if product.inventory else 0
    if item.quantity > available:
        return "INSUFFICIENT_STOCK"
    return None


def to_out(cart: Cart | None) -> CartOut:
    lines: list[CartLine] = []
    subtotal = Decimal("0")
    for item in cart.items if cart else []:
        product = item.product
        line_total = money(product.price * item.quantity)
        issue = _line_issue(item)
        if issue is None:
            subtotal += line_total
        lines.append(
            CartLine(
                id=item.id,
                product=CartProduct(
                    id=product.id,
                    sku=product.sku,
                    name=product.name,
                    slug=product.slug,
                    image_url=product.image_url,
                    price=product.price,
                    is_active=product.is_active,
                    quantity_available=product.inventory.quantity_available if product.inventory else 0,
                ),
                quantity=item.quantity,
                unit_price=product.price,
                line_total=line_total,
                is_available=issue is None,
                issue=issue,
            )
        )
    if lines and behaviour_service.defect_active("cart_tax_miscalculated"):
        totals = calculate_totals(subtotal, tax_rate=DEFECT_TAX_RATE)
    else:
        totals = calculate_totals(subtotal)
    return CartOut(
        id=cart.id if cart else None,
        items=lines,
        item_count=sum(line.quantity for line in lines),
        totals=Totals(**totals.__dict__),
        can_checkout=bool(lines) and all(line.is_available for line in lines),
    )


def _validate_quantity(db: Session, product: Product, quantity: int) -> None:
    max_per_item = int(get_setting(db, "store.max_quantity_per_item"))
    if quantity > max_per_item:
        raise AppError(
            f"You can buy at most {max_per_item} units of one product.",
            code="QUANTITY_LIMIT_EXCEEDED",
            status_code=422,
            details=[{"field": "quantity", "message": f"Maximum is {max_per_item}"}],
        )
    available = product.inventory.quantity_available if product.inventory else 0
    if quantity > available and not behaviour_service.defect_active("cart_ignores_stock"):
        raise ConflictError(
            f"Only {available} unit(s) of '{product.name}' are in stock."
            if available
            else f"'{product.name}' is out of stock.",
            code="INSUFFICIENT_STOCK",
            details=[{"field": "quantity", "message": f"Available: {available}"}],
        )


def _product(db: Session, product_id: int) -> Product:
    product = db.get(Product, product_id)
    if product is None:
        raise NotFoundError("Product not found.", code="PRODUCT_NOT_FOUND")
    if not product.is_active:
        raise ConflictError("This product is no longer available.", code="PRODUCT_UNAVAILABLE")
    return product


def view(db: Session, user: User) -> CartOut:
    db.expire_all()  # re-read lines, prices and stock after any change in this session
    return to_out(get_active_cart(db, user))


def add_item(db: Session, user: User, data: CartItemAdd) -> CartOut:
    product = _product(db, data.product_id)
    cart = get_active_cart(db, user, create=True)
    assert cart is not None
    existing = next((item for item in cart.items if item.product_id == product.id), None)
    new_quantity = data.quantity + (existing.quantity if existing else 0)
    _validate_quantity(db, product, new_quantity)
    if existing:
        existing.quantity = new_quantity
    else:
        cart.items.append(CartItem(product_id=product.id, quantity=data.quantity, product=product))
    try:
        db.commit()
    except IntegrityError as exc:  # same product added twice concurrently
        db.rollback()
        raise ConflictError("The cart changed meanwhile. Please try again.", code="CART_CONFLICT") from exc
    return view(db, user)


def _own_item(db: Session, user: User, item_id: int) -> CartItem:
    cart = get_active_cart(db, user)
    item = next((i for i in cart.items if i.id == item_id), None) if cart else None
    if item is None:
        raise NotFoundError("Cart item not found.", code="CART_ITEM_NOT_FOUND")
    return item


def update_item(db: Session, user: User, item_id: int, quantity: int) -> CartOut:
    item = _own_item(db, user, item_id)
    _validate_quantity(db, item.product, quantity)
    if behaviour_service.persona_active(user, Persona.PROBLEM, "quantity_update_ignored"):
        return view(db, user)  # answers 200 but nothing changed
    item.quantity = quantity
    db.commit()
    return view(db, user)


def remove_item(db: Session, user: User, item_id: int) -> CartOut:
    item = _own_item(db, user, item_id)
    behaviour_service.persona_error(user, "cart_remove_fails")
    db.delete(item)
    db.commit()
    return view(db, user)


def clear(db: Session, user: User) -> CartOut:
    cart = get_active_cart(db, user)
    if cart:
        cart.items.clear()
        db.commit()
    return view(db, user)
