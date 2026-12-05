"""Cart, checkout, orders and returns for the signed-in customer."""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Response, status

from app.api.deps import Client, DbSession, require_permissions
from app.core.permissions import Perm
from app.models import User
from app.models.enums import OrderStatus, PaymentStatus
from app.schemas.common import Page, error_responses
from app.schemas.order import (
    CancelRequest,
    CartItemAdd,
    CartItemUpdate,
    CartOut,
    CheckoutRequest,
    OrderDetail,
    OrderSummary,
    PaymentOut,
    PaymentWithOrder,
    ReturnCreate,
    ReturnOut,
)
from app.services import behaviour_service, cart_service, order_service

cart_router = APIRouter(prefix="/cart", tags=["Cart"])
checkout_router = APIRouter(tags=["Checkout"])
orders_router = APIRouter(tags=["Orders"])
payments_router = APIRouter(tags=["Payments"])

Shopper = Annotated[User, Depends(require_permissions(Perm.CART_MANAGE))]
Buyer = Annotated[User, Depends(require_permissions(Perm.ORDERS_PLACE))]
Returner = Annotated[User, Depends(require_permissions(Perm.RETURNS_CREATE))]


# --- Cart ---------------------------------------------------------------------------------
@cart_router.get(
    "",
    response_model=CartOut,
    summary="Current cart with backend-calculated totals",
    responses=error_responses(401, 403),
)
def get_cart(db: DbSession, user: Shopper) -> CartOut:
    """Lines whose product became inactive or lacks stock are flagged (`is_available=false`)
    and excluded from the totals; `can_checkout` is false until they are fixed."""
    return cart_service.view(db, user)


@cart_router.post(
    "/items",
    response_model=CartOut,
    status_code=status.HTTP_201_CREATED,
    summary="Add a product (merges with an existing line)",
    responses=error_responses(401, 403, 404, 409, 422),
)
def add_item(payload: CartItemAdd, db: DbSession, user: Shopper) -> CartOut:
    """* **409 INSUFFICIENT_STOCK**: the resulting quantity exceeds stock.
    * **422 QUANTITY_LIMIT_EXCEEDED**: more than `store.max_quantity_per_item` (default 10).
    * **409 PRODUCT_UNAVAILABLE**: the product is inactive.
    """
    return cart_service.add_item(db, user, payload)


@cart_router.patch(
    "/items/{item_id}",
    response_model=CartOut,
    summary="Change a line's quantity",
    responses=error_responses(401, 403, 404, 409, 422),
)
def update_item(item_id: int, payload: CartItemUpdate, db: DbSession, user: Shopper) -> CartOut:
    return cart_service.update_item(db, user, item_id, payload.quantity)


@cart_router.delete(
    "/items/{item_id}",
    response_model=CartOut,
    summary="Remove a line",
    responses=error_responses(401, 403, 404),
)
def remove_item(item_id: int, db: DbSession, user: Shopper) -> CartOut:
    return cart_service.remove_item(db, user, item_id)


@cart_router.delete(
    "", response_model=CartOut, summary="Remove all lines", responses=error_responses(401, 403)
)
def clear_cart(db: DbSession, user: Shopper) -> CartOut:
    return cart_service.clear(db, user)


# --- Checkout ----------------------------------------------------------------------------
@checkout_router.post(
    "/checkout",
    response_model=OrderDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Place an order from the cart",
    responses={
        200: {
            "model": OrderDetail,
            "description": "Replay: an order already exists for this Idempotency-Key",
        },
        **error_responses(401, 402, 403, 404, 409, 422),
    },
)
def checkout(
    payload: CheckoutRequest,
    response: Response,
    db: DbSession,
    user: Buyer,
    client: Client,
    idempotency_key: Annotated[
        str | None,
        Header(
            alias="Idempotency-Key",
            min_length=8,
            max_length=100,
            pattern=r"^[A-Za-z0-9._:-]+$",
            description="Unique per checkout attempt. Re-sending it returns the original order.",
        ),
    ] = None,
) -> OrderDetail:
    """Creates the order, charges the (simulated) payment and deducts stock in one transaction.

    **Payment** (`payment.method`): `card` (see test cards in the API docs), `paypal` (always
    approved) or `cash_on_delivery` (order stays `pending` until delivered).

    | Result | Status |
    |---|---|
    | Order created | **201**, status `confirmed` (card/PayPal) or `pending` (cash) |
    | Same `Idempotency-Key` sent again | **200** with the original order, header `Idempotent-Replayed: true` |
    | Card declined | **402 PAYMENT_DECLINED**; a `payment_failed` order is recorded, stock and cart unchanged |
    | Invalid card number / expired card | **422** INVALID_CARD_NUMBER / CARD_EXPIRED; nothing recorded |
    | Empty cart | **409 CART_EMPTY** |
    | Not enough stock | **409 INSUFFICIENT_STOCK** with one detail per SKU |

    Test cards: `4242 4242 4242 4242` approved, `4000 0000 0000 0002` declined,
    `4000 0000 0000 9995` insufficient funds, `4000 0000 0000 0069` expired, `4000 0000 0000 0127` bad CVC.
    """
    behaviour_service.persona_delay(user, "slow_checkout")
    order, created = order_service.checkout(db, user, payload, idempotency_key, client)
    if not created:
        response.status_code = status.HTTP_200_OK
        response.headers["Idempotent-Replayed"] = "true"
    return order


# --- Orders -----------------------------------------------------------------------------
@orders_router.get(
    "/orders",
    response_model=Page[OrderSummary],
    summary="Your order history",
    responses=error_responses(401, 403),
)
def list_orders(
    db: DbSession,
    user: Buyer,
    status_filter: Annotated[OrderStatus | None, Query(alias="status")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 10,
) -> dict:
    return order_service.list_for_user(db, user, page, page_size, status_filter)


@orders_router.get(
    "/orders/by-number/{order_number}",
    response_model=OrderDetail,
    summary="Find one of your orders by order number",
    responses=error_responses(401, 403, 404),
)
def get_order_by_number(order_number: str, db: DbSession, user: Buyer) -> OrderDetail:
    return order_service.to_detail(db, order_service.get_own_by_number(db, user, order_number))


@orders_router.get(
    "/orders/{order_id}",
    response_model=OrderDetail,
    summary="Order details",
    responses=error_responses(401, 403, 404),
)
def get_order(order_id: int, db: DbSession, user: Buyer) -> OrderDetail:
    """Another customer's order returns **404 ORDER_NOT_FOUND** (not 403), so order ids
    cannot be probed."""
    return order_service.to_detail(db, order_service.get_own(db, user, order_id))


@orders_router.post(
    "/orders/{order_id}/cancel",
    response_model=OrderDetail,
    summary="Cancel an order",
    responses=error_responses(401, 403, 404, 409, 422),
)
def cancel_order(order_id: int, payload: CancelRequest, db: DbSession, user: Buyer) -> OrderDetail:
    """Customers may cancel `pending` and `confirmed` orders. Stock is restored and the
    payment refunded (or voided). Other statuses return **409 ORDER_NOT_CANCELLABLE**."""
    return order_service.cancel_own(db, user, order_id, payload.reason)


@orders_router.post(
    "/orders/{order_id}/returns",
    response_model=ReturnOut,
    status_code=status.HTTP_201_CREATED,
    summary="Request a return for an order line",
    responses=error_responses(401, 403, 404, 409, 422),
)
def request_return(order_id: int, payload: ReturnCreate, db: DbSession, user: Returner) -> ReturnOut:
    """Only for `delivered` orders within `store.return_window_days` (default 30) of delivery.
    The quantity may not exceed what was bought minus earlier (non-rejected) returns."""
    return order_service.request_return(db, user, order_id, payload)


@orders_router.get(
    "/returns",
    response_model=Page[ReturnOut],
    summary="Your return requests",
    responses=error_responses(401, 403),
)
def list_returns(
    db: DbSession,
    user: Returner,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 10,
) -> dict:
    return order_service.list_returns_for_user(db, user, page, page_size)


# --- Payments ---------------------------------------------------------------------------------
@payments_router.get(
    "/payments",
    response_model=Page[PaymentWithOrder],
    summary="Your payment attempts (newest first)",
    responses=error_responses(401, 403),
)
def list_my_payments(
    db: DbSession,
    user: Buyer,
    status_filter: Annotated[PaymentStatus | None, Query(alias="status")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> dict:
    """Includes failed attempts: a declined card creates a `failed` payment on a `payment_failed` order."""
    return order_service.payments_for_user(db, user, page, page_size, status_filter)


@payments_router.get(
    "/orders/{order_id}/payments",
    response_model=list[PaymentOut],
    summary="Payments of one of your orders",
    responses=error_responses(401, 403, 404),
)
def list_order_payments(order_id: int, db: DbSession, user: Buyer) -> list[PaymentOut]:
    """Another customer's order returns **404**, never 403."""
    return order_service.payments_for_order(db, user, order_id)
