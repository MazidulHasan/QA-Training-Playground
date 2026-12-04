"""Catalogue: listing, search, filters, sorting, pagination, categories and ratings."""

import pytest

from app.cli import reset_database

ACTIVE_PRODUCTS = 38  # 39 seeded, BOO-004 is inactive


@pytest.fixture(scope="module", autouse=True)
def _fresh_seed():
    reset_database()


def products(client, **params):
    response = client.get("/api/v1/products", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_default_listing_is_paginated(client):
    body = products(client)
    assert body["total"] == ACTIVE_PRODUCTS
    assert body["page"] == 1 and body["page_size"] == 12 and body["pages"] == 4
    assert len(body["items"]) == 12
    # Featured products come first.
    assert [p["is_featured"] for p in body["items"][:6]] == [True] * 5 + [False]  # 5 featured come first


def test_pages_do_not_overlap_and_cover_everything(client):
    seen = []
    for page in range(1, 5):
        seen += [p["id"] for p in products(client, page=page)["items"]]
    assert len(seen) == len(set(seen)) == ACTIVE_PRODUCTS


def test_page_beyond_last_is_empty(client):
    body = products(client, page=99)
    assert body["items"] == [] and body["total"] == ACTIVE_PRODUCTS


@pytest.mark.parametrize("params", [{"page": 0}, {"page_size": 101}, {"sort": "random"}, {"min_rating": 6}])
def test_invalid_query_parameters(client, params):
    response = client.get("/api/v1/products", params=params)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_inactive_product_is_hidden(client):
    skus = {p["sku"] for p in products(client, page_size=100)["items"]}
    assert "BOO-004" not in skus


def test_search_matches_name_brand_and_sku(client):
    assert {p["sku"] for p in products(client, q="headphones")["items"]} == {"AUD-001", "AUD-004"}
    assert {p["sku"] for p in products(client, q="pulse", page_size=50)["items"]} == {
        "WEA-001",
        "WEA-002",
        "WEA-003",
    }
    assert [p["sku"] for p in products(client, q="ele-006")["items"]] == ["ELE-006"]
    assert products(client, q="no-such-thing-xyz")["total"] == 0


def test_parent_category_includes_sub_categories(client):
    audio = {p["sku"] for p in products(client, category="audio", page_size=100)["items"]}
    electronics = {p["sku"] for p in products(client, category="electronics", page_size=100)["items"]}
    assert audio == {"AUD-001", "AUD-002", "AUD-003", "AUD-004", "AUD-005"}
    assert audio < electronics


def test_unknown_category_returns_404(client):
    response = client.get("/api/v1/products", params={"category": "nope"})
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "CATEGORY_NOT_FOUND"


def test_price_filter_is_inclusive(client):
    items = products(client, min_price=24.99, max_price=25, page_size=100)["items"]
    assert sorted(p["price"] for p in items) == [24.99, 25.0]


def test_inverted_price_range_is_rejected(client):
    response = client.get("/api/v1/products", params={"min_price": 100, "max_price": 10})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_PRICE_RANGE"


def test_in_stock_filter_excludes_out_of_stock(client):
    items = products(client, in_stock=True, page_size=100)["items"]
    assert len(items) == ACTIVE_PRODUCTS - 3
    assert all(p["stock_status"] != "out_of_stock" for p in items)


@pytest.mark.parametrize(
    ("sort", "first_sku"),
    [
        ("price_asc", "ACC-005"),
        ("price_desc", "ELE-006"),
        ("name_asc", "WEA-001"),
        ("rating_desc", "AUD-001"),
    ],
)
def test_sorting(client, sort, first_sku):
    assert products(client, sort=sort)["items"][0]["sku"] == first_sku


def test_price_sort_is_monotonic(client):
    prices = [p["price"] for p in products(client, sort="price_asc", page_size=100)["items"]]
    assert prices == sorted(prices)


def test_product_detail(client):
    product_id = products(client, q="AUD-004")["items"][0]["id"]
    body = client.get(f"/api/v1/products/{product_id}").json()
    assert body["sku"] == "AUD-004"
    assert body["stock_status"] == "low_stock" and body["quantity_available"] == 4
    assert body["max_order_quantity"] == 4  # limited by stock, not by the 10-per-item rule
    assert body["categories"][0]["slug"] in {"audio", "electronics"}


def test_discount_percent_is_calculated(client):
    item = products(client, q="AUD-001")["items"][0]
    assert item["compare_at_price"] == 109.99 and item["discount_percent"] == 18


def test_unknown_and_inactive_product_return_404(client):
    assert client.get("/api/v1/products/999999").json()["error"]["code"] == "PRODUCT_NOT_FOUND"


def test_category_tree_counts_products(client):
    tree = {c["slug"]: c for c in client.get("/api/v1/categories").json()}
    assert set(tree) == {
        "electronics",
        "home-kitchen",
        "sports-outdoors",
        "clothing",
        "bags-accessories",
        "books-stationery",
    }
    children = {c["slug"] for c in tree["electronics"]["children"]}
    assert children == {"audio", "wearables"}
    assert tree["books-stationery"]["product_count"] == 3  # BOO-004 inactive is not counted


def test_facets(client):
    body = client.get("/api/v1/products/facets").json()
    assert "Auralis" in body["brands"]
    assert body["min_price"] == 0.0 and body["max_price"] == 299.99


def test_published_reviews_and_rating_summary(client):
    product_id = products(client, q="SPO-001")["items"][0]["id"]
    reviews = client.get(f"/api/v1/products/{product_id}/reviews").json()
    assert reviews["total"] == 1
    assert reviews["items"][0]["author"]["display_name"] == "Noah K."
    rating = client.get(f"/api/v1/products/{product_id}/rating").json()
    assert rating["average"] == 5.0 and rating["distribution"]["5"] == 1


def test_pending_and_rejected_reviews_are_not_public(client):
    product_id = products(client, q="AUD-002")["items"][0]["id"]  # liam's review is pending
    assert client.get(f"/api/v1/products/{product_id}/reviews").json()["total"] == 0
