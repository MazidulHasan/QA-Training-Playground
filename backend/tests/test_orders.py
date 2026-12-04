"""Order access control, cancellation, fulfilment, returns and reviews."""

from tests.conftest import admin_headers, auth_headers, checkout, login, new_customer, product_id, stock_of


def place_order(client, customer, sku="SPO-004", quantity=1, payment=None):
    client.post(
        "/api/v1/cart/items",
        headers=customer["headers"],
        json={"product_id": product_id(client, sku), "quantity": quantity},
    )
    response = checkout(client, customer, payment=payment)
    assert response.status_code == 201, response.text
    return response.json()


def set_status(client, order_id, status, admin=None):
    return client.patch(
        f"/api/v1/admin/orders/{order_id}/status",
        json={"status": status},
        headers=admin or admin_headers(client),
    )


def deliver(client, order_id):
    admin = admin_headers(client)
    for status in ("processing", "shipped", "delivered"):
        assert set_status(client, order_id, status, admin).status_code == 200


def test_history_is_private(client):
    owner, other = new_customer(client), new_customer(client)
    order = place_order(client, owner)
    assert client.get(f"/api/v1/orders/{order['id']}", headers=other["headers"]).status_code == 404
    assert client.get("/api/v1/orders", headers=other["headers"]).json()["total"] == 0


def test_standard_user_sees_only_own_seeded_orders(client):
    headers = auth_headers(login(client, "standard_user")["access_token"])
    orders = client.get("/api/v1/orders", headers=headers, params={"page_size": 100}).json()
    assert orders["total"] >= 4
    for summary in orders["items"]:
        detail = client.get(f"/api/v1/orders/{summary['id']}", headers=headers)
        assert detail.status_code == 200


def test_seeded_order_keeps_purchase_price(client):
    headers = auth_headers(login(client, "standard_user")["access_token"])
    detail = client.get("/api/v1/orders/by-number/ORD-100002", headers=headers).json()
    headphones = next(i for i in detail["items"] if i["sku"] == "AUD-001")
    assert headphones["unit_price"] == 99.99  # today's price is 89.99


def test_customer_cancellation_restores_stock(client):
    customer = new_customer(client)
    before = stock_of(client, "SPO-002")
    order = place_order(client, customer, "SPO-002", 2)
    assert stock_of(client, "SPO-002") == before - 2
    response = client.post(
        f"/api/v1/orders/{order['id']}/cancel",
        json={"reason": "Changed my mind"},
        headers=customer["headers"],
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "cancelled" and body["payments"][0]["status"] == "refunded"
    assert stock_of(client, "SPO-002") == before
    again = client.post(
        f"/api/v1/orders/{order['id']}/cancel", json={"reason": "again"}, headers=customer["headers"]
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "ORDER_NOT_CANCELLABLE"


def test_shipped_orders_cannot_be_cancelled_by_customer(client):
    customer = new_customer(client)
    order = place_order(client, customer)
    set_status(client, order["id"], "processing")
    assert (
        client.post(
            f"/api/v1/orders/{order['id']}/cancel", json={"reason": "too late"}, headers=customer["headers"]
        ).status_code
        == 409
    )


def test_admin_status_transitions(client):
    customer = new_customer(client)
    order = place_order(client, customer)
    invalid = set_status(client, order["id"], "delivered")
    assert invalid.status_code == 409 and invalid.json()["error"]["code"] == "INVALID_STATUS_TRANSITION"
    deliver(client, order["id"])
    detail = client.get(f"/api/v1/orders/{order['id']}", headers=customer["headers"]).json()
    assert detail["status"] == "delivered" and detail["shipped_at"] and detail["delivered_at"]
    assert detail["can_return"] is True and detail["can_cancel"] is False


def test_cash_on_delivery_is_captured_on_delivery(client):
    customer = new_customer(client)
    order = place_order(client, customer, "BOO-002", payment={"method": "cash_on_delivery"})
    admin = admin_headers(client)
    for status in ("confirmed", "processing", "shipped", "delivered"):
        assert set_status(client, order["id"], status, admin).status_code == 200
    detail = client.get(f"/api/v1/orders/{order['id']}", headers=customer["headers"]).json()
    assert detail["payments"][0]["status"] == "captured"


def test_full_return_and_refund_flow(client):
    customer = new_customer(client)
    order = place_order(client, customer, "SPO-004", 2)
    deliver(client, order["id"])
    item_id = order["items"][0]["id"]

    too_many = client.post(
        f"/api/v1/orders/{order['id']}/returns",
        headers=customer["headers"],
        json={"order_item_id": item_id, "quantity": 3, "reason": "damaged"},
    )
    assert too_many.status_code == 409 and too_many.json()["error"]["code"] == "RETURN_QUANTITY_EXCEEDED"

    created = client.post(
        f"/api/v1/orders/{order['id']}/returns",
        headers=customer["headers"],
        json={"order_item_id": item_id, "quantity": 2, "reason": "damaged", "comment": "Dented"},
    )
    assert created.status_code == 201
    rma = created.json()
    assert rma["status"] == "requested" and rma["return_number"].startswith("RMA-")

    admin = admin_headers(client)
    skip = client.patch(f"/api/v1/admin/returns/{rma['id']}", json={"status": "refunded"}, headers=admin)
    assert skip.status_code == 409

    stock_before = stock_of(client, "SPO-004")
    for status in ("approved", "received", "refunded"):
        response = client.patch(f"/api/v1/admin/returns/{rma['id']}", json={"status": status}, headers=admin)
        assert response.status_code == 200, response.text
    assert stock_of(client, "SPO-004") == stock_before + 2  # restocked on receipt
    refunded = response.json()
    assert refunded["refund_amount"] == round(18.99 * 2 * 1.08, 2)
    detail = client.get(f"/api/v1/orders/{order['id']}", headers=customer["headers"]).json()
    assert detail["status"] == "refunded" and detail["payments"][0]["status"] == "refunded"


def test_return_requires_delivered_order(client):
    customer = new_customer(client)
    order = place_order(client, customer)
    response = client.post(
        f"/api/v1/orders/{order['id']}/returns",
        headers=customer["headers"],
        json={"order_item_id": order["items"][0]["id"], "quantity": 1, "reason": "other"},
    )
    assert response.status_code == 409 and response.json()["error"]["code"] == "RETURN_NOT_ALLOWED"


def test_seeded_old_deliveries_are_outside_return_window(client):
    headers = auth_headers(login(client, "standard_user")["access_token"])
    detail = client.get("/api/v1/orders/by-number/ORD-100002", headers=headers).json()
    assert detail["can_return"] is False
    response = client.post(
        f"/api/v1/orders/{detail['id']}/returns",
        headers=headers,
        json={"order_item_id": detail["items"][0]["id"], "quantity": 1, "reason": "other"},
    )
    assert response.json()["error"]["code"] == "RETURN_WINDOW_EXPIRED"


def test_reviews_only_for_received_products(client):
    customer = new_customer(client)
    pid = product_id(client, "CLO-004")
    review = {"rating": 4, "title": "Nice socks", "body": "Warm, soft and they fit well."}

    assert (
        client.get(f"/api/v1/products/{pid}/reviews/eligibility", headers=customer["headers"]).json()[
            "reason"
        ]
        == "NOT_PURCHASED"
    )
    early = client.post(f"/api/v1/products/{pid}/reviews", json=review, headers=customer["headers"])
    assert early.status_code == 403 and early.json()["error"]["code"] == "NOT_PURCHASED"

    order = place_order(client, customer, "CLO-004")
    assert (
        client.post(f"/api/v1/products/{pid}/reviews", json=review, headers=customer["headers"]).status_code
        == 403
    )  # not delivered yet
    deliver(client, order["id"])

    created = client.post(f"/api/v1/products/{pid}/reviews", json=review, headers=customer["headers"])
    assert created.status_code == 201
    assert created.json()["is_verified_purchase"] is True
    duplicate = client.post(f"/api/v1/products/{pid}/reviews", json=review, headers=customer["headers"])
    assert duplicate.status_code == 409 and duplicate.json()["error"]["code"] == "ALREADY_REVIEWED"
    edited = client.patch(
        f"/api/v1/reviews/{created.json()['id']}", json={"rating": 5}, headers=customer["headers"]
    )
    assert edited.json()["rating"] == 5
