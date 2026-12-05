"""Checkout, orders, cancellation and returns.

Business rules implemented here (see docs/QA_TRAINING_SCENARIOS.md):

* Totals are calculated on the backend from current prices; clients never send prices.
* Order lines keep a snapshot of name, SKU and unit price at purchase time.
* Checkout locks the cart and the inventory rows (``SELECT ... FOR UPDATE``, in product-id
  order to avoid deadlocks), so concurrent checkouts can never oversell.
* An ``Idempotency-Key`` makes checkout safe to retry: the same key returns the same order.
* A declined payment records a ``payment_failed`` order, does **not** touch inventory and
  keeps the cart, so the customer can retry with another card.
* Cancelling an order whose stock was deducted (pending / confirmed / processing) restores
  the inventory and refunds or voids the payment.
* Customers only ever see their own orders: another customer's order id returns 404.
"""

from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import Select, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.errors import AppError, ConflictError, NotFoundError
from app.core.pricing import TAX_RATE, calculate_totals, money
from app.db.pagination import paginate
from app.models import Address, Inventory, Order, OrderItem, Payment, ReturnRequest, User
from app.models.enums import (
    CartStatus,
    NotificationType,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    Persona,
    ReturnStatus,
)
from app.schemas.order import (
    CheckoutRequest,
    OrderDetail,
    OrderItemOut,
    OrderSummary,
    PaymentOut,
    ReturnCreate,
    ReturnOut,
    ShippingAddress,
)
from app.services import (
    audit_service,
    behaviour_service,
    cart_service,
    notification_service,
    payment_gateway,
)
from app.services.auth_service import ClientInfo
from app.services.settings_service import get_setting

CUSTOMER_CANCELLABLE = {OrderStatus.PENDING, OrderStatus.CONFIRMED}
# Statuses in which the order's stock has been deducted but the goods have not left.
STOCK_HELD = {OrderStatus.PENDING, OrderStatus.CONFIRMED, OrderStatus.PROCESSING}
ADMIN_TRANSITIONS: dict[str, set[str]] = {
    OrderStatus.PENDING: {OrderStatus.CONFIRMED, OrderStatus.CANCELLED},
    OrderStatus.CONFIRMED: {OrderStatus.PROCESSING, OrderStatus.CANCELLED},
    OrderStatus.PROCESSING: {OrderStatus.SHIPPED, OrderStatus.CANCELLED},
    OrderStatus.SHIPPED: {OrderStatus.DELIVERED},
    OrderStatus.PAYMENT_FAILED: {OrderStatus.CANCELLED},
}
RETURN_TRANSITIONS: dict[str, set[str]] = {
    ReturnStatus.REQUESTED: {ReturnStatus.APPROVED, ReturnStatus.REJECTED},
    ReturnStatus.APPROVED: {ReturnStatus.RECEIVED, ReturnStatus.REJECTED},
    ReturnStatus.RECEIVED: {ReturnStatus.REFUNDED},
}


class PaymentDeclinedError(AppError):
    status_code = 402
    code = "PAYMENT_DECLINED"


# --- Representations ----------------------------------------------------------------
def _order_options():
    return (selectinload(Order.items), selectinload(Order.payments))


def _returned_quantities(db: Session, order_id: int) -> dict[int, int]:
    rows = db.execute(
        select(ReturnRequest.order_item_id, func.sum(ReturnRequest.quantity))
        .where(ReturnRequest.order_id == order_id, ReturnRequest.status != ReturnStatus.REJECTED)
        .group_by(ReturnRequest.order_item_id)
    ).all()
    return {item_id: int(total) for item_id, total in rows}


def _return_deadline(db: Session, order: Order) -> datetime | None:
    if order.status != OrderStatus.DELIVERED or order.delivered_at is None:
        return None
    return order.delivered_at + timedelta(days=int(get_setting(db, "store.return_window_days")))


def to_summary(order: Order) -> OrderSummary:
    return OrderSummary(
        id=order.id,
        order_number=order.order_number,
        status=order.status,
        placed_at=order.placed_at,
        item_count=sum(item.quantity for item in order.items),
        grand_total=order.grand_total,
        currency=order.currency,
    )


def to_detail(db: Session, order: Order) -> OrderDetail:
    returned = _returned_quantities(db, order.id)
    deadline = _return_deadline(db, order)
    can_return = deadline is not None and datetime.now(UTC) <= deadline
    items = []
    for item in order.items:
        already = returned.get(item.id, 0)
        items.append(
            OrderItemOut(
                id=item.id,
                product_id=item.product_id,
                sku=item.sku,
                product_name=item.product_name,
                unit_price=item.unit_price,
                quantity=item.quantity,
                line_total=item.line_total,
                returned_quantity=already,
                returnable_quantity=max(0, item.quantity - already) if can_return else 0,
            )
        )
    return OrderDetail(
        **to_summary(order).model_dump(),
        subtotal=order.subtotal,
        discount_total=order.discount_total,
        shipping_total=order.shipping_total,
        tax_total=order.tax_total,
        shipping_address=ShippingAddress(
            full_name=order.ship_full_name,
            line1=order.ship_line1,
            line2=order.ship_line2,
            city=order.ship_city,
            state=order.ship_state,
            postal_code=order.ship_postal_code,
            country=order.ship_country,
            phone=order.ship_phone,
        ),
        notes=order.notes,
        items=items,
        payments=[PaymentOut.model_validate(p) for p in order.payments],
        shipped_at=order.shipped_at,
        delivered_at=order.delivered_at,
        cancelled_at=order.cancelled_at,
        cancel_reason=order.cancel_reason,
        can_cancel=order.status in CUSTOMER_CANCELLABLE,
        can_return=can_return and any(i.returnable_quantity > 0 for i in items),
        return_deadline=deadline,
    )


# --- Checkout --------------------------------------------------------------------------
def _existing_by_key(db: Session, user: User, key: str | None) -> Order | None:
    if not key:
        return None
    return db.scalar(
        select(Order).where(Order.user_id == user.id, Order.idempotency_key == key).options(*_order_options())
    )


def _shipping_snapshot(db: Session, user: User, data: CheckoutRequest) -> dict[str, Any]:
    if data.shipping_address_id is not None:
        address = db.get(Address, data.shipping_address_id)
        if address is None or address.user_id != user.id:
            raise NotFoundError("Shipping address not found.", code="ADDRESS_NOT_FOUND")
        source: Any = address
        snapshot = {"shipping_address_id": address.id}
    elif data.shipping_address is not None:
        source = data.shipping_address
        snapshot = {"shipping_address_id": None}
    else:
        raise AppError(
            "A shipping address is required.",
            code="SHIPPING_ADDRESS_REQUIRED",
            status_code=422,
            details=[
                {"field": "shipping_address_id", "message": "Provide shipping_address_id or shipping_address"}
            ],
        )
    for field in ("full_name", "line1", "line2", "city", "state", "postal_code", "country", "phone"):
        snapshot[f"ship_{field}"] = getattr(source, field)
    return snapshot


def _lock_inventory(db: Session, product_ids: Iterable[int]) -> dict[int, Inventory]:
    rows = db.scalars(
        select(Inventory)
        .where(Inventory.product_id.in_(sorted(product_ids)))
        .order_by(Inventory.product_id)
        .with_for_update()
        # The cart query may already have loaded these rows into the session; without this the
        # locked read would keep the stale in-memory values and two checkouts could both sell
        # the last unit.
        .execution_options(populate_existing=True)
    ).all()
    return {row.product_id: row for row in rows}


def checkout(
    db: Session, user: User, data: CheckoutRequest, idempotency_key: str | None, client: ClientInfo
) -> tuple[OrderDetail, bool]:
    """Place an order from the active cart. Returns (order, created)."""
    replay = _existing_by_key(db, user, idempotency_key)
    if replay:
        return to_detail(db, replay), False

    # Validate the card format before taking any locks.
    if data.payment.method == PaymentMethod.CARD:
        payment_gateway.validate_card(data.payment.card)
        if behaviour_service.persona_active(user, Persona.ERROR, "card_gateway_error"):
            raise AppError(
                "The payment provider could not be reached. Please try again later.",
                code="PAYMENT_GATEWAY_ERROR",
                status_code=502,
            )
    shipping = _shipping_snapshot(db, user, data)

    cart = cart_service.get_active_cart(db, user, lock=True)
    if cart is None or not cart.items:
        # A concurrent request with the same key may have just converted the cart.
        replay = _existing_by_key(db, user, idempotency_key)
        if replay:
            return to_detail(db, replay), False
        raise ConflictError("Your cart is empty.", code="CART_EMPTY")

    stock = _lock_inventory(db, (item.product_id for item in cart.items))
    problems = []
    for item in cart.items:
        product = item.product
        available = stock[product.id].quantity_available if product.id in stock else 0
        if not product.is_active:
            problems.append({"field": product.sku, "message": f"'{product.name}' is no longer available."})
        elif item.quantity > available:
            problems.append(
                {"field": product.sku, "message": f"Only {available} unit(s) of '{product.name}' in stock."}
            )
    if problems:
        raise ConflictError(
            "Some items in your cart are unavailable. Update your cart and try again.",
            code="INSUFFICIENT_STOCK",
            details=problems,
        )

    lines = [
        OrderItem(
            product_id=item.product_id,
            product_name=item.product.name,
            sku=item.product.sku,
            unit_price=item.product.price,
            quantity=item.quantity,
            line_total=money(item.product.price * item.quantity),
        )
        for item in cart.items
    ]
    totals = calculate_totals(sum((line.line_total for line in lines), Decimal("0")))

    method = data.payment.method
    if method == PaymentMethod.CARD:
        result = payment_gateway.charge_card(data.payment.card)
    elif method == PaymentMethod.PAYPAL:
        result = payment_gateway.charge_paypal()
    else:
        result = None  # cash on delivery: paid when delivered

    now = datetime.now(UTC)
    declined = result is not None and not result.approved
    order = Order(
        user_id=user.id,
        status=OrderStatus.PAYMENT_FAILED
        if declined
        else (OrderStatus.PENDING if result is None else OrderStatus.CONFIRMED),
        subtotal=totals.subtotal,
        discount_total=totals.discount_total,
        shipping_total=totals.shipping_total,
        tax_total=totals.tax_total,
        grand_total=totals.grand_total,
        notes=data.notes,
        # A failed attempt must not consume the key, so the customer can retry with it.
        idempotency_key=None if declined else idempotency_key,
        placed_at=now,
        items=lines,
        **shipping,
    )
    order.payments.append(
        Payment(
            amount=totals.grand_total,
            method=method,
            status=PaymentStatus.PENDING
            if result is None
            else (PaymentStatus.FAILED if declined else PaymentStatus.CAPTURED),
            provider_reference=result.reference if result else None,
            card_brand=result.card_brand if result else None,
            card_last4=result.card_last4 if result else None,
            failure_reason=result.failure_reason if result else None,
            processed_at=now if result else None,
        )
    )
    db.add(order)

    if not declined:
        for line in lines:
            inventory = stock[line.product_id]
            inventory.quantity_available -= line.quantity
            inventory.version += 1
        cart.status = CartStatus.CONVERTED

    try:
        db.flush()
    except IntegrityError:
        # Lost a race with a concurrent request using the same idempotency key.
        db.rollback()
        replay = _existing_by_key(db, user, idempotency_key)
        if replay:
            return to_detail(db, replay), False
        raise

    if declined:
        notification_service.notify(
            db,
            user.id,
            NotificationType.PAYMENT,
            f"Payment failed for {order.order_number}",
            f"{result.failure_reason} Your cart has been kept so you can try again.",
            f"/orders/{order.id}",
        )
        audit_service.record(
            db,
            "order.payment_failed",
            actor=user,
            entity_type="order",
            entity_id=order.id,
            details={"order_number": order.order_number, "reason": result.failure_reason},
            ip_address=client.ip_address,
            request_id=client.request_id,
        )
        db.commit()
        raise PaymentDeclinedError(
            result.failure_reason,
            details=[{"field": "order_number", "message": order.order_number}],
        )

    notification_service.notify(
        db,
        user.id,
        NotificationType.ORDER,
        f"Order {order.order_number} placed",
        f"Thank you! We received your order totalling ${order.grand_total}.",
        f"/orders/{order.id}",
    )
    audit_service.record(
        db,
        "order.placed",
        actor=user,
        entity_type="order",
        entity_id=order.id,
        details={
            "order_number": order.order_number,
            "grand_total": str(order.grand_total),
            "payment_method": method,
            "items": len(lines),
        },
        ip_address=client.ip_address,
        request_id=client.request_id,
    )
    db.commit()
    db.refresh(order)
    return to_detail(db, order), True


# --- Customer order access ------------------------------------------------------------
def list_for_user(db: Session, user: User, page: int, page_size: int, status: str | None) -> dict[str, Any]:
    stmt = select(Order).where(Order.user_id == user.id).options(selectinload(Order.items))
    if status:
        stmt = stmt.where(Order.status == status)
    result = paginate(db, stmt.order_by(Order.placed_at.desc(), Order.id.desc()), page, page_size)
    result["items"] = [to_summary(o) for o in result["items"]]
    return result


def get_own(db: Session, user: User, order_id: int, *, lock: bool = False) -> Order:
    stmt = select(Order).where(Order.id == order_id).options(*_order_options())
    if lock:
        stmt = stmt.with_for_update(of=Order).execution_options(populate_existing=True)
    order = db.scalar(stmt)
    if order is None or order.user_id != user.id:
        raise NotFoundError("Order not found.", code="ORDER_NOT_FOUND")
    return order


def get_own_by_number(db: Session, user: User, order_number: str) -> Order:
    order = db.scalar(
        select(Order).where(Order.order_number == order_number.upper()).options(*_order_options())
    )
    if order is None or order.user_id != user.id:
        raise NotFoundError("Order not found.", code="ORDER_NOT_FOUND")
    return order


def _restore_stock(db: Session, order: Order) -> None:
    stock = _lock_inventory(db, (item.product_id for item in order.items))
    for item in order.items:
        if item.product_id in stock:
            stock[item.product_id].quantity_available += item.quantity
            stock[item.product_id].version += 1


def _cancel(db: Session, order: Order, reason: str, actor: User) -> None:
    if order.status in STOCK_HELD and not behaviour_service.defect_active("cancel_keeps_stock"):
        _restore_stock(db, order)
    now = datetime.now(UTC)
    for payment in order.payments:
        if payment.status in {PaymentStatus.CAPTURED, PaymentStatus.AUTHORIZED}:
            payment.status = PaymentStatus.REFUNDED
            payment.processed_at = now
        elif payment.status == PaymentStatus.PENDING:
            payment.status = PaymentStatus.FAILED
            payment.failure_reason = "Order cancelled before payment."
    previous = order.status
    order.status = OrderStatus.CANCELLED
    order.cancelled_at = now
    order.cancel_reason = reason
    notification_service.notify(
        db,
        order.user_id,
        NotificationType.ORDER,
        f"Order {order.order_number} cancelled",
        f"Your order was cancelled ({reason}). Any payment has been refunded.",
        f"/orders/{order.id}",
    )
    audit_service.record(
        db,
        "order.cancelled",
        actor=actor,
        entity_type="order",
        entity_id=order.id,
        details={"from": previous, "reason": reason, "stock_restored": previous in STOCK_HELD},
    )


def cancel_own(db: Session, user: User, order_id: int, reason: str) -> OrderDetail:
    order = get_own(db, user, order_id, lock=True)
    if order.status not in CUSTOMER_CANCELLABLE:
        raise ConflictError(
            f"Orders with status '{order.status}' can no longer be cancelled.",
            code="ORDER_NOT_CANCELLABLE",
        )
    _cancel(db, order, reason, user)
    db.commit()
    return to_detail(db, order)


# --- Returns -------------------------------------------------------------------------------
def return_to_out(rr: ReturnRequest) -> ReturnOut:
    return ReturnOut(
        id=rr.id,
        return_number=rr.return_number,
        order_id=rr.order_id,
        order_number=rr.order.order_number,
        order_item_id=rr.order_item_id,
        product_name=rr.order_item.product_name,
        sku=rr.order_item.sku,
        quantity=rr.quantity,
        reason=rr.reason,
        comment=rr.comment,
        status=rr.status,
        resolution_note=rr.resolution_note,
        refund_amount=rr.refund_amount,
        created_at=rr.created_at,
        resolved_at=rr.resolved_at,
    )


def _return_query() -> Select:
    return select(ReturnRequest).options(
        joinedload(ReturnRequest.order), joinedload(ReturnRequest.order_item)
    )


def request_return(db: Session, user: User, order_id: int, data: ReturnCreate) -> ReturnOut:
    order = get_own(db, user, order_id, lock=True)
    if order.status != OrderStatus.DELIVERED:
        raise ConflictError("Only delivered orders can be returned.", code="RETURN_NOT_ALLOWED")
    deadline = _return_deadline(db, order)
    if deadline is None or datetime.now(UTC) > deadline:
        raise ConflictError("The return window for this order has closed.", code="RETURN_WINDOW_EXPIRED")
    item = next((i for i in order.items if i.id == data.order_item_id), None)
    if item is None:
        raise NotFoundError("This item is not part of the order.", code="ORDER_ITEM_NOT_FOUND")
    remaining = item.quantity - _returned_quantities(db, order.id).get(item.id, 0)
    if data.quantity > remaining:
        raise ConflictError(
            f"You can return at most {remaining} more unit(s) of this item.",
            code="RETURN_QUANTITY_EXCEEDED",
            details=[{"field": "quantity", "message": f"Maximum is {remaining}"}],
        )
    rr = ReturnRequest(
        order_id=order.id,
        order_item_id=item.id,
        user_id=user.id,
        quantity=data.quantity,
        reason=data.reason,
        comment=data.comment,
    )
    db.add(rr)
    db.flush()
    notification_service.notify(
        db,
        user.id,
        NotificationType.RETURN,
        f"Return {rr.return_number} requested",
        f"We received your return request for {item.product_name}.",
        f"/orders/{order.id}",
    )
    audit_service.record(
        db,
        "return.requested",
        actor=user,
        entity_type="return_request",
        entity_id=rr.id,
        details={"order_number": order.order_number, "sku": item.sku, "quantity": data.quantity},
    )
    db.commit()
    return return_to_out(db.scalar(_return_query().where(ReturnRequest.id == rr.id)))


def list_returns_for_user(db: Session, user: User, page: int, page_size: int) -> dict[str, Any]:
    stmt = _return_query().where(ReturnRequest.user_id == user.id)
    result = paginate(
        db, stmt.order_by(ReturnRequest.created_at.desc(), ReturnRequest.id.desc()), page, page_size
    )
    result["items"] = [return_to_out(r) for r in result["items"]]
    return result


# --- Back office -----------------------------------------------------------------------------
def admin_list(
    db: Session,
    page: int,
    page_size: int,
    *,
    status: str | None = None,
    q: str | None = None,
    user_id: int | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> dict[str, Any]:
    stmt = (
        select(Order)
        .join(User, User.id == Order.user_id)
        .options(selectinload(Order.items), joinedload(Order.user))
    )
    if status:
        stmt = stmt.where(Order.status == status)
    if user_id:
        stmt = stmt.where(Order.user_id == user_id)
    if q:
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(Order.order_number.ilike(pattern), User.username.ilike(pattern), User.email.ilike(pattern))
        )
    if date_from:
        stmt = stmt.where(Order.placed_at >= date_from)
    if date_to:
        stmt = stmt.where(Order.placed_at <= date_to)
    result = paginate(db, stmt.order_by(Order.placed_at.desc(), Order.id.desc()), page, page_size)
    result["items"] = [
        {
            **to_summary(o).model_dump(),
            "customer": {
                "id": o.user.id,
                "username": o.user.username,
                "full_name": o.user.full_name,
                "email": o.user.email,
            },
        }
        for o in result["items"]
    ]
    return result


def admin_get(db: Session, order_id: int, *, lock: bool = False) -> Order:
    stmt = select(Order).where(Order.id == order_id).options(*_order_options(), joinedload(Order.user))
    if lock:
        stmt = stmt.with_for_update(of=Order).execution_options(populate_existing=True)
    order = db.scalar(stmt)
    if order is None:
        raise NotFoundError("Order not found.", code="ORDER_NOT_FOUND")
    return order


def admin_detail(db: Session, order: Order) -> dict[str, Any]:
    returns = db.scalars(_return_query().where(ReturnRequest.order_id == order.id).order_by(ReturnRequest.id))
    return {
        **to_detail(db, order).model_dump(),
        "customer": {
            "id": order.user.id,
            "username": order.user.username,
            "full_name": order.user.full_name,
            "email": order.user.email,
        },
        "allowed_transitions": sorted(ADMIN_TRANSITIONS.get(order.status, set())),
        "returns": [return_to_out(r) for r in returns],
    }


def admin_update_status(
    db: Session, admin: User, order_id: int, new_status: OrderStatus, note: str | None
) -> dict[str, Any]:
    order = admin_get(db, order_id, lock=True)
    allowed = ADMIN_TRANSITIONS.get(order.status, set())
    if new_status not in allowed:
        raise ConflictError(
            f"Cannot change an order from '{order.status}' to '{new_status}'.",
            code="INVALID_STATUS_TRANSITION",
            details=[{"field": "status", "message": f"Allowed: {', '.join(sorted(allowed)) or 'none'}"}],
        )
    if new_status == OrderStatus.CANCELLED:
        _cancel(db, order, note or "Cancelled by the store.", admin)
    else:
        previous = order.status
        now = datetime.now(UTC)
        order.status = new_status
        if new_status == OrderStatus.SHIPPED:
            order.shipped_at = now
        if new_status == OrderStatus.DELIVERED:
            order.delivered_at = now
            for payment in order.payments:  # cash on delivery is collected now
                if payment.status == PaymentStatus.PENDING:
                    payment.status = PaymentStatus.CAPTURED
                    payment.processed_at = now
        if new_status == OrderStatus.CONFIRMED:
            for payment in order.payments:
                if (
                    payment.status == PaymentStatus.PENDING
                    and payment.method != PaymentMethod.CASH_ON_DELIVERY
                ):
                    payment.status = PaymentStatus.CAPTURED
                    payment.processed_at = now
        notification_service.notify(
            db,
            order.user_id,
            NotificationType.ORDER,
            f"Order {order.order_number} {new_status}",
            note or f"Your order is now {new_status}.",
            f"/orders/{order.id}",
        )
        audit_service.record(
            db,
            "order.status_changed",
            actor=admin,
            entity_type="order",
            entity_id=order.id,
            details={"from": previous, "to": new_status, "note": note},
        )
    db.commit()
    return admin_detail(db, admin_get(db, order_id))


def admin_list_returns(db: Session, page: int, page_size: int, status: str | None) -> dict[str, Any]:
    stmt = _return_query()
    if status:
        stmt = stmt.where(ReturnRequest.status == status)
    result = paginate(
        db, stmt.order_by(ReturnRequest.created_at.desc(), ReturnRequest.id.desc()), page, page_size
    )
    result["items"] = [return_to_out(r) for r in result["items"]]
    return result


def admin_update_return(
    db: Session, admin: User, return_id: int, new_status: ReturnStatus, note: str | None
) -> ReturnOut:
    rr = db.scalar(
        _return_query()
        .where(ReturnRequest.id == return_id)
        .with_for_update(of=ReturnRequest)
        .execution_options(populate_existing=True)
    )
    if rr is None:
        raise NotFoundError("Return request not found.", code="RETURN_NOT_FOUND")
    allowed = RETURN_TRANSITIONS.get(rr.status, set())
    if new_status not in allowed:
        raise ConflictError(
            f"Cannot change a return from '{rr.status}' to '{new_status}'.",
            code="INVALID_STATUS_TRANSITION",
            details=[{"field": "status", "message": f"Allowed: {', '.join(sorted(allowed)) or 'none'}"}],
        )
    now = datetime.now(UTC)
    previous = rr.status
    rr.status = new_status
    rr.resolution_note = note or rr.resolution_note
    if new_status in {ReturnStatus.REJECTED, ReturnStatus.REFUNDED}:
        rr.resolved_at = now
    if new_status == ReturnStatus.RECEIVED:  # goods are back in the warehouse
        stock = _lock_inventory(db, [rr.order_item.product_id])
        if rr.order_item.product_id in stock:
            stock[rr.order_item.product_id].quantity_available += rr.quantity
            stock[rr.order_item.product_id].version += 1
    if new_status == ReturnStatus.REFUNDED:
        rr.refund_amount = money(rr.order_item.unit_price * rr.quantity * (1 + TAX_RATE))
        _refund_order_if_fully_returned(db, rr.order)
    notification_service.notify(
        db,
        rr.user_id,
        NotificationType.RETURN,
        f"Return {rr.return_number} {new_status}",
        note or f"Your return request is now {new_status}.",
        f"/orders/{rr.order_id}",
    )
    audit_service.record(
        db,
        "return.status_changed",
        actor=admin,
        entity_type="return_request",
        entity_id=rr.id,
        details={"from": previous, "to": new_status, "note": note},
    )
    db.commit()
    return return_to_out(db.scalar(_return_query().where(ReturnRequest.id == return_id)))


def _refund_order_if_fully_returned(db: Session, order: Order) -> None:
    db.flush()
    refunded = dict(
        db.execute(
            select(ReturnRequest.order_item_id, func.sum(ReturnRequest.quantity))
            .where(ReturnRequest.order_id == order.id, ReturnRequest.status == ReturnStatus.REFUNDED)
            .group_by(ReturnRequest.order_item_id)
        ).all()
    )
    if all(refunded.get(item.id, 0) >= item.quantity for item in order.items):
        order.status = OrderStatus.REFUNDED
        for payment in order.payments:
            if payment.status == PaymentStatus.CAPTURED:
                payment.status = PaymentStatus.REFUNDED


def _payment_query() -> Select:
    return (
        select(Payment, Order.order_number, User.username)
        .join(Order, Order.id == Payment.order_id)
        .join(User, User.id == Order.user_id)
    )


def _admin_payment(payment: Payment, order_number: str, username: str) -> dict[str, Any]:
    return {
        **PaymentOut.model_validate(payment).model_dump(),
        "order_id": payment.order_id,
        "order_number": order_number,
        "username": username,
    }


def admin_list_payments(
    db: Session, page: int, page_size: int, status: str | None, method: str | None
) -> dict[str, Any]:
    stmt = _payment_query()
    if status:
        stmt = stmt.where(Payment.status == status)
    if method:
        stmt = stmt.where(Payment.method == method)
    result = paginate(
        db, stmt.order_by(Payment.created_at.desc(), Payment.id.desc()), page, page_size, scalars=False
    )
    result["items"] = [_admin_payment(*row) for row in result["items"]]
    return result


def admin_get_payment(db: Session, payment_id: int) -> dict[str, Any]:
    row = db.execute(_payment_query().where(Payment.id == payment_id)).first()
    if row is None:
        raise NotFoundError("Payment not found.", code="PAYMENT_NOT_FOUND")
    return _admin_payment(*row)


def payments_for_user(
    db: Session, user: User, page: int, page_size: int, status: str | None
) -> dict[str, Any]:
    stmt = _payment_query().where(Order.user_id == user.id)
    if status:
        stmt = stmt.where(Payment.status == status)
    result = paginate(
        db, stmt.order_by(Payment.created_at.desc(), Payment.id.desc()), page, page_size, scalars=False
    )
    result["items"] = [
        {**PaymentOut.model_validate(p).model_dump(), "order_id": p.order_id, "order_number": number}
        for p, number, _ in result["items"]
    ]
    return result


def payments_for_order(db: Session, user: User, order_id: int) -> list[PaymentOut]:
    order = get_own(db, user, order_id)
    payments = db.scalars(
        select(Payment).where(Payment.order_id == order.id).order_by(Payment.created_at, Payment.id)
    )
    return [PaymentOut.model_validate(p) for p in payments]


def admin_get_return(db: Session, return_id: int) -> ReturnOut:
    rr = db.scalar(_return_query().where(ReturnRequest.id == return_id))
    if rr is None:
        raise NotFoundError("Return request not found.", code="RETURN_NOT_FOUND")
    return return_to_out(rr)


def products_in_orders(db: Session, product_id: int) -> bool:
    return bool(db.scalar(select(OrderItem.id).where(OrderItem.product_id == product_id).limit(1)))
