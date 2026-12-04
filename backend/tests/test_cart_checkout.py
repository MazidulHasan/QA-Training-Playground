"""Cart rules, checkout, payments, idempotency and concurrency."""

import threading
import uuid

from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import ADDRESS, VISA_OK, admin_headers, checkout, new_customer, product_id, stock_of

DECLINED = {**VISA_OK, "number": "4000 0000 0000 0002"}


def add(client, customer, sku, quantity=1):
    return client.post(
        "/api/v1/cart/items",
        headers=customer["headers"],
        json={"product_id": product_id(client, sku), "quantity": quantity},
    )


# --- Cart ------------------------------------------------------------------------------------
def test_cart_requires_authentication(client):
    assert client.get("/api/v1/cart").status_code == 401


def test_empty_cart(client):
    cart = client.get("/api/v1/cart", headers=new_customer(client)["headers"]).json()
    assert cart["id"] is None and cart["items"] == [] and cart["can_checkout"] is False
    assert cart["totals"]["grand_total"] == 0


def test_add_merge_and_totals_calculated_by_backend(client):
    customer = new_customer(client)
    add(client, customer, "SPO-004", 1)
    cart = add(client, customer, "SPO-004", 2).json()  # merges into one line
    assert len(cart["items"]) == 1 and cart["items"][0]["quantity"] == 3
    totals = cart["totals"]
    assert totals["subtotal"] == 56.97  # 3 x 18.99
    assert totals["shipping_total"] == 0.0  # free from $50
    assert totals["tax_total"] == 4.56  # 8%
    assert totals["grand_total"] == 61.53


def test_small_order_pays_shipping(client):
    customer = new_customer(client)
    totals = add(client, customer, "BOO-002", 1).json()["totals"]
    assert totals["shipping_total"] == 5.99 and totals["grand_total"] == round(12.50 + 5.99 + 1.00, 2)


def test_cannot_add_more_than_stock(client):
    customer = new_customer(client)
    response = add(client, customer, "AUD-004", 5)  # only 4 in stock
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "INSUFFICIENT_STOCK"


def test_cannot_add_out_of_stock_product(client):
    response = add(client, new_customer(client), "AUD-005", 1)
    assert response.status_code == 409 and response.json()["error"]["code"] == "INSUFFICIENT_STOCK"


def test_quantity_limit_per_item(client):
    response = add(client, new_customer(client), "SPO-004", 11)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "QUANTITY_LIMIT_EXCEEDED"


def test_inactive_product_cannot_be_added(client):
    response = add(client, new_customer(client), "BOO-004", 1)
    assert response.status_code == 409 and response.json()["error"]["code"] == "PRODUCT_UNAVAILABLE"


def test_invalid_quantities_are_validation_errors(client):
    customer = new_customer(client)
    for quantity in (0, -1, "two"):
        response = client.post(
            "/api/v1/cart/items", headers=customer["headers"], json={"product_id": 1, "quantity": quantity}
        )
        assert response.status_code == 422


def test_update_and_remove_lines(client):
    customer = new_customer(client)
    line = add(client, customer, "SPO-002", 1).json()["items"][0]
    updated = client.patch(
        f"/api/v1/cart/items/{line['id']}", json={"quantity": 4}, headers=customer["headers"]
    )
    assert updated.json()["items"][0]["quantity"] == 4
    removed = client.delete(f"/api/v1/cart/items/{line['id']}", headers=customer["headers"])
    assert removed.json()["items"] == []


def test_cannot_touch_another_customers_cart_line(client):
    owner, intruder = new_customer(client), new_customer(client)
    line = add(client, owner, "SPO-002", 1).json()["items"][0]
    response = client.patch(
        f"/api/v1/cart/items/{line['id']}", json={"quantity": 2}, headers=intruder["headers"]
    )
    assert response.status_code == 404


# --- Checkout -----------------------------------------------------------------------------------
def test_successful_card_checkout(client):
    customer = new_customer(client)
    before = stock_of(client, "ELE-002")
    add(client, customer, "ELE-002", 2)
    response = checkout(client, customer)
    assert response.status_code == 201, response.text
    order = response.json()
    assert order["status"] == "confirmed"
    assert order["order_number"].startswith("ORD-")
    assert order["items"][0]["unit_price"] == 29.99 and order["items"][0]["quantity"] == 2
    assert order["payments"][0]["status"] == "captured" and order["payments"][0]["card_last4"] == "4242"
    assert order["grand_total"] == round(59.98 + 4.80, 2)
    assert stock_of(client, "ELE-002") == before - 2
    assert client.get("/api/v1/cart", headers=customer["headers"]).json()["items"] == []
    unread = client.get(
        "/api/v1/notifications", params={"unread_only": True}, headers=customer["headers"]
    ).json()
    assert any(order["order_number"] in n["title"] for n in unread["items"])


def test_idempotent_checkout_creates_one_order(client):
    customer = new_customer(client)
    before = stock_of(client, "SPO-004")
    add(client, customer, "SPO-004", 1)
    key = f"test-{uuid.uuid4().hex}"
    first = checkout(client, customer, key=key)
    second = checkout(client, customer, key=key)
    assert first.status_code == 201 and second.status_code == 200
    assert second.headers["idempotent-replayed"] == "true"
    assert first.json()["id"] == second.json()["id"]
    assert stock_of(client, "SPO-004") == before - 1
    assert client.get("/api/v1/orders", headers=customer["headers"]).json()["total"] == 1


def test_checkout_without_key_and_empty_cart_is_rejected(client):
    customer = new_customer(client)
    add(client, customer, "SPO-004", 1)
    assert checkout(client, customer).status_code == 201
    again = checkout(client, customer)
    assert again.status_code == 409 and again.json()["error"]["code"] == "CART_EMPTY"


def test_declined_card_keeps_cart_and_stock(client):
    customer = new_customer(client)
    before = stock_of(client, "SPO-002")
    add(client, customer, "SPO-002", 1)
    response = checkout(client, customer, payment={"method": "card", "card": DECLINED})
    assert response.status_code == 402
    error = response.json()["error"]
    assert error["code"] == "PAYMENT_DECLINED"
    order_number = error["details"][0]["message"]
    assert stock_of(client, "SPO-002") == before
    assert len(client.get("/api/v1/cart", headers=customer["headers"]).json()["items"]) == 1
    failed = client.get(f"/api/v1/orders/by-number/{order_number}", headers=customer["headers"]).json()
    assert failed["status"] == "payment_failed" and failed["payments"][0]["status"] == "failed"
    # Retrying with a good card succeeds.
    assert checkout(client, customer).status_code == 201


def test_insufficient_funds_card(client):
    customer = new_customer(client)
    add(client, customer, "SPO-002", 1)
    card = {**VISA_OK, "number": "4000000000009995"}
    response = checkout(client, customer, payment={"method": "card", "card": card})
    assert response.status_code == 402 and "insufficient funds" in response.json()["error"]["message"]


def test_invalid_and_expired_cards_create_nothing(client):
    customer = new_customer(client)
    add(client, customer, "SPO-002", 1)
    bad_luhn = checkout(
        client, customer, payment={"method": "card", "card": {**VISA_OK, "number": "4242424242424241"}}
    )
    expired = checkout(client, customer, payment={"method": "card", "card": {**VISA_OK, "expiry_year": 2020}})
    assert bad_luhn.json()["error"]["code"] == "INVALID_CARD_NUMBER"
    assert expired.json()["error"]["code"] == "CARD_EXPIRED"
    assert client.get("/api/v1/orders", headers=customer["headers"]).json()["total"] == 0


def test_cash_on_delivery_order_is_pending(client):
    customer = new_customer(client)
    add(client, customer, "BOO-002", 1)
    order = checkout(client, customer, payment={"method": "cash_on_delivery"}).json()
    assert order["status"] == "pending" and order["payments"][0]["status"] == "pending"


def test_one_off_shipping_address(client):
    customer = new_customer(client, with_address=False)
    add(client, customer, "BOO-002", 1)
    response = client.post(
        "/api/v1/checkout",
        headers=customer["headers"],
        json={
            "shipping_address": {**ADDRESS, "city": "Elsewhere"},
            "payment": {"method": "paypal", "paypal_email": "a@example.com"},
        },
    )
    assert response.status_code == 201
    assert response.json()["shipping_address"]["city"] == "Elsewhere"


def test_missing_shipping_address(client):
    customer = new_customer(client, with_address=False)
    add(client, customer, "BOO-002", 1)
    response = client.post(
        "/api/v1/checkout", headers=customer["headers"], json={"payment": {"method": "cash_on_delivery"}}
    )
    assert response.status_code == 422 and response.json()["error"]["code"] == "SHIPPING_ADDRESS_REQUIRED"


def test_cannot_ship_to_another_customers_address(client):
    owner, intruder = new_customer(client), new_customer(client)
    add(client, intruder, "BOO-002", 1)
    response = checkout(client, {**intruder, "address_id": owner["address_id"]})
    assert response.status_code == 404 and response.json()["error"]["code"] == "ADDRESS_NOT_FOUND"


def test_concurrent_checkouts_never_oversell(client):
    admin = admin_headers(client)
    sku = f"LAST-{uuid.uuid4().hex[:6].upper()}"
    created = client.post(
        "/api/v1/admin/products",
        headers=admin,
        json={
            "sku": sku,
            "name": "Last Unit Lamp",
            "description": "Only one left in the warehouse.",
            "price": 20,
            "category_ids": [1],
            "quantity_available": 1,
        },
    )
    assert created.status_code == 201, created.text
    pid = created.json()["id"]
    buyers = [new_customer(client) for _ in range(2)]
    for buyer in buyers:
        assert (
            client.post(
                "/api/v1/cart/items", headers=buyer["headers"], json={"product_id": pid, "quantity": 1}
            ).status_code
            == 201
        )

    results: list[int] = []
    barrier = threading.Barrier(2)

    def attempt(buyer):
        with TestClient(create_app()) as own_client:
            barrier.wait()
            results.append(checkout(own_client, buyer).status_code)

    threads = [threading.Thread(target=attempt, args=(b,)) for b in buyers]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == [201, 409]
    assert stock_of(client, sku) == 0
