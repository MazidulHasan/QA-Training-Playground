"""Deterministic seed dataset.

Everything here is fixed input: no random values and no "now()" timestamps.
All dates are offsets from ``BASE_DATE``, so every reset produces exactly the
same rows, ids and order numbers.

Deliberate edge cases for testers:
  * out-of-stock products (stock 0) and low-stock products (stock <= threshold)
  * one inactive (discontinued) product: BOO-004
  * one free product (price 0.00): ACC-005
  * one product with a very long name: HOM-007
  * a customer name containing an apostrophe (Liam O'Connor) for SQL escaping
  * an inactive customer account: ethan_davis
  * order items whose purchase price differs from today's product price
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal

BASE_DATE = datetime(2026, 1, 5, 9, 0, tzinfo=UTC)


# --------------------------------------------------------------------------- #
# Categories
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class CategorySeed:
    slug: str
    name: str
    description: str
    parent: str | None = None


CATEGORIES: list[CategorySeed] = [
    CategorySeed("electronics", "Electronics", "Tablets, cameras, computer accessories and power."),
    CategorySeed("audio", "Audio", "Headphones, earbuds and speakers.", parent="electronics"),
    CategorySeed("wearables", "Wearables", "Smartwatches and fitness trackers.", parent="electronics"),
    CategorySeed("home-kitchen", "Home & Kitchen", "Appliances, cookware and home comfort."),
    CategorySeed("sports-outdoors", "Sports & Outdoors", "Fitness, running and hiking gear."),
    CategorySeed("clothing", "Clothing", "Everyday apparel and outerwear."),
    CategorySeed("bags-accessories", "Bags & Accessories", "Backpacks, wallets, sunglasses and cases."),
    CategorySeed("books-stationery", "Books & Stationery", "Books, notebooks and writing supplies."),
]


# --------------------------------------------------------------------------- #
# Products
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class ProductSeed:
    sku: str
    name: str
    brand: str
    price: str
    stock: int
    categories: tuple[str, ...]
    description: str
    compare_at_price: str | None = None
    is_active: bool = True
    is_featured: bool = False
    low_stock_threshold: int = 5


PRODUCTS: list[ProductSeed] = [
    # --- Audio ---------------------------------------------------------------
    ProductSeed(
        "AUD-001",
        "SoundPro X1 Wireless Headphones",
        "Auralis",
        "89.99",
        42,
        ("audio", "electronics"),
        "Over-ear wireless headphones with active noise cancellation and 30-hour battery life.",
        compare_at_price="109.99",
        is_featured=True,
    ),
    ProductSeed(
        "AUD-002",
        "BassBuds Pro Earbuds",
        "Auralis",
        "59.99",
        120,
        ("audio", "electronics"),
        "True wireless earbuds with deep bass, IPX4 sweat resistance and a pocket charging case.",
    ),
    ProductSeed(
        "AUD-003",
        "Sonic Boom Bluetooth Speaker",
        "Volto",
        "35.99",
        18,
        ("audio", "electronics"),
        "Compact 360-degree speaker with 12 hours of playback and a built-in microphone.",
        compare_at_price="39.99",
    ),
    ProductSeed(
        "AUD-004",
        "StudioMonitor Over-Ear Headphones",
        "Volto",
        "149.00",
        4,
        ("audio", "electronics"),
        "Closed-back studio headphones with a flat frequency response for mixing and editing.",
    ),
    ProductSeed(
        "AUD-005",
        "PartyWave Portable Speaker",
        "Volto",
        "79.50",
        0,
        ("audio", "electronics"),
        "Rugged party speaker with light show, 20 hours of battery and stereo pairing.",
    ),
    # --- Wearables -----------------------------------------------------------
    ProductSeed(
        "WEA-001",
        "Active 5 Smartwatch",
        "Pulse",
        "119.99",
        25,
        ("wearables", "electronics"),
        "Smartwatch with heart-rate tracking, GPS, sleep insights and a 7-day battery.",
        compare_at_price="149.99",
        is_featured=True,
    ),
    ProductSeed(
        "WEA-002",
        "FitBand Lite Fitness Tracker",
        "Pulse",
        "39.99",
        60,
        ("wearables", "electronics"),
        "Slim fitness band that counts steps, tracks workouts and monitors sleep.",
    ),
    ProductSeed(
        "WEA-003",
        "TrailMaster GPS Watch",
        "Pulse",
        "229.00",
        3,
        ("wearables", "electronics"),
        "Outdoor GPS watch with topographic maps, barometer and 40-hour GPS mode.",
    ),
    # --- Electronics ---------------------------------------------------------
    ProductSeed(
        "ELE-001",
        'Nova 10" Tablet',
        "Nexa",
        "249.99",
        15,
        ("electronics",),
        "10-inch tablet with a full-HD display, 128 GB storage and all-day battery.",
        is_featured=True,
    ),
    ProductSeed(
        "ELE-002",
        "PowerCore 20000 Power Bank",
        "Nexa",
        "29.99",
        200,
        ("electronics",),
        "20,000 mAh power bank with USB-C fast charging for phones, tablets and laptops.",
    ),
    ProductSeed(
        "ELE-003",
        "SnapCam 4K Action Camera",
        "Nexa",
        "189.00",
        9,
        ("electronics",),
        "Waterproof 4K action camera with image stabilisation and a wide-angle lens.",
        compare_at_price="219.00",
    ),
    ProductSeed(
        "ELE-004",
        "ProTouch Wireless Mouse",
        "Keyline",
        "24.99",
        75,
        ("electronics",),
        "Ergonomic wireless mouse with silent clicks and a 12-month battery life.",
    ),
    ProductSeed(
        "ELE-005",
        "SilentKeys Mechanical Keyboard",
        "Keyline",
        "89.00",
        0,
        ("electronics",),
        "Low-noise mechanical keyboard with hot-swappable switches and white backlight.",
    ),
    ProductSeed(
        "ELE-006",
        'UltraView 27" Monitor',
        "Keyline",
        "299.99",
        7,
        ("electronics",),
        "27-inch QHD IPS monitor with 144 Hz refresh rate and height-adjustable stand.",
        compare_at_price="349.99",
    ),
    # --- Home & Kitchen ------------------------------------------------------
    ProductSeed(
        "HOM-001",
        "BrewMaster Coffee Maker",
        "CasaPlus",
        "64.99",
        30,
        ("home-kitchen",),
        "12-cup programmable drip coffee maker with a thermal carafe.",
    ),
    ProductSeed(
        "HOM-002",
        "ChefPro Knife Set (5 pcs)",
        "CasaPlus",
        "49.99",
        22,
        ("home-kitchen",),
        "Five stainless-steel kitchen knives with a bamboo storage block.",
    ),
    ProductSeed(
        "HOM-003",
        "AeroCrisp Air Fryer",
        "CasaPlus",
        "99.99",
        14,
        ("home-kitchen",),
        "5.5-litre air fryer with eight presets and a dishwasher-safe basket.",
        compare_at_price="129.99",
        is_featured=True,
    ),
    ProductSeed(
        "HOM-004",
        "Lumi Smart LED Bulb (2-pack)",
        "Lumi",
        "19.99",
        150,
        ("home-kitchen", "electronics"),
        "Dimmable colour smart bulbs that work with voice assistants. No hub required.",
    ),
    ProductSeed(
        "HOM-005",
        "CozyKnit Throw Blanket",
        "Hearth",
        "34.50",
        2,
        ("home-kitchen",),
        "Chunky knit throw blanket made from soft, breathable cotton.",
    ),
    ProductSeed(
        "HOM-006",
        "PureMist Humidifier",
        "Lumi",
        "44.00",
        0,
        ("home-kitchen",),
        "Quiet ultrasonic humidifier with a 4-litre tank and auto shut-off.",
    ),
    ProductSeed(
        "HOM-007",
        "Ultra-Comfort Ergonomic Memory Foam Office Chair Cushion with Lumbar Support and Cooling Gel Layer",
        "Hearth",
        "59.99",
        19,
        ("home-kitchen",),
        "Seat cushion and lumbar pillow set with cooling gel for long working days.",
    ),
    # --- Sports & Outdoors ---------------------------------------------------
    ProductSeed(
        "SPO-001",
        "Urban X1 Running Shoes",
        "Stride",
        "74.99",
        40,
        ("sports-outdoors", "clothing"),
        "Lightweight running shoes with responsive cushioning and breathable mesh.",
        is_featured=True,
    ),
    ProductSeed(
        "SPO-002",
        "FlexGrip Yoga Mat",
        "Stride",
        "25.00",
        85,
        ("sports-outdoors",),
        "6 mm non-slip yoga mat with carrying strap.",
    ),
    ProductSeed(
        "SPO-003",
        "Summit 30L Hiking Backpack",
        "Ridgeline",
        "69.99",
        12,
        ("sports-outdoors", "bags-accessories"),
        "30-litre hiking pack with rain cover, hydration sleeve and ventilated back panel.",
        compare_at_price="84.99",
    ),
    ProductSeed(
        "SPO-004",
        "HydroSteel Water Bottle 1L",
        "Ridgeline",
        "18.99",
        300,
        ("sports-outdoors",),
        "Insulated stainless-steel bottle that keeps drinks cold for 24 hours.",
    ),
    ProductSeed(
        "SPO-005",
        "Adjustable Dumbbell Set 20kg",
        "IronCore",
        "139.00",
        5,
        ("sports-outdoors",),
        "Pair of adjustable dumbbells from 2 to 10 kg each with a quick-lock system.",
    ),
    # --- Clothing ------------------------------------------------------------
    ProductSeed(
        "CLO-001",
        "Essential Cotton T-Shirt",
        "Threadline",
        "14.99",
        250,
        ("clothing",),
        "Classic crew-neck T-shirt made from 100% organic cotton.",
        compare_at_price="19.99",
    ),
    ProductSeed(
        "CLO-002",
        "Classic Denim Jacket",
        "Threadline",
        "79.00",
        16,
        ("clothing",),
        "Timeless denim jacket with button front and chest pockets.",
    ),
    ProductSeed(
        "CLO-003",
        "All-Weather Rain Jacket",
        "Ridgeline",
        "99.00",
        1,
        ("clothing", "sports-outdoors"),
        "Waterproof, breathable shell jacket with taped seams and packable hood.",
    ),
    ProductSeed(
        "CLO-004",
        "Merino Wool Socks (3-pack)",
        "Threadline",
        "22.00",
        95,
        ("clothing",),
        "Cushioned merino socks that regulate temperature and resist odour.",
    ),
    # --- Bags & Accessories --------------------------------------------------
    ProductSeed(
        "ACC-001",
        "Explorer Laptop Backpack",
        "Ridgeline",
        "42.49",
        33,
        ("bags-accessories",),
        "Water-resistant backpack with padded 15.6-inch laptop compartment and USB port.",
        compare_at_price="49.99",
    ),
    ProductSeed(
        "ACC-002",
        "Polarized Sunglasses",
        "Solis",
        "28.99",
        47,
        ("bags-accessories",),
        "Lightweight polarised sunglasses with UV400 protection.",
    ),
    ProductSeed(
        "ACC-003",
        "Leather Card Wallet",
        "Solis",
        "32.00",
        28,
        ("bags-accessories",),
        "Slim full-grain leather wallet with RFID blocking.",
    ),
    ProductSeed(
        "ACC-004",
        "ProTech Phone Case",
        "Nexa",
        "15.99",
        110,
        ("bags-accessories", "electronics"),
        "Shock-absorbing phone case with raised edges and a matte finish.",
    ),
    ProductSeed(
        "ACC-005",
        "Playground Sticker Pack",
        "Inkwell Press",
        "0.00",
        500,
        ("bags-accessories",),
        "Free pack of ten vinyl stickers. Limit one per order. Ideal for boundary testing.",
    ),
    # --- Books & Stationery --------------------------------------------------
    ProductSeed(
        "BOO-001",
        "Testing in Practice (Paperback)",
        "Inkwell Press",
        "39.95",
        20,
        ("books-stationery",),
        "A practical guide to software testing, from test design to automation strategy.",
    ),
    ProductSeed(
        "BOO-002",
        "Dot-Grid Notebook A5",
        "Inkwell Press",
        "12.50",
        140,
        ("books-stationery",),
        "Lay-flat A5 notebook with 160 dot-grid pages of fountain-pen-friendly paper.",
    ),
    ProductSeed(
        "BOO-003",
        "Gel Pen Set (12 colours)",
        "Inkwell Press",
        "9.99",
        64,
        ("books-stationery",),
        "Twelve quick-drying gel pens with comfortable grips.",
    ),
    ProductSeed(
        "BOO-004",
        "Vintage Brass Desk Lamp",
        "Lumi",
        "54.00",
        10,
        ("home-kitchen", "books-stationery"),
        "Discontinued: classic brass desk lamp with a green glass shade.",
        is_active=False,
    ),
]


# --------------------------------------------------------------------------- #
# Users
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class UserSeed:
    username: str
    email: str
    first_name: str
    last_name: str
    phone: str | None
    roles: tuple[str, ...] = ("customer",)
    persona: str | None = None
    password: str = "demo"  # "demo" -> DEMO_USER_PASSWORD, "admin" -> ADMIN_PASSWORD
    is_active: bool = True
    is_locked: bool = False
    locked_reason: str | None = None


USERS: list[UserSeed] = [
    # Personas (see docs/USER_PERSONAS.md)
    UserSeed(
        "standard_user",
        "standard_user@playground.example.com",
        "Alex",
        "Carter",
        "+1-555-0101",
        persona="standard_user",
    ),
    UserSeed(
        "locked_out_user",
        "locked_out_user@playground.example.com",
        "Lena",
        "Lockwood",
        "+1-555-0102",
        persona="locked_out_user",
        is_locked=True,
        locked_reason="This account has been locked by an administrator.",
    ),
    UserSeed(
        "problem_user",
        "problem_user@playground.example.com",
        "Priya",
        "Patel",
        "+1-555-0103",
        persona="problem_user",
    ),
    UserSeed(
        "performance_glitch_user",
        "performance_glitch_user@playground.example.com",
        "Marcus",
        "Reed",
        "+1-555-0104",
        persona="performance_glitch_user",
    ),
    UserSeed(
        "error_user",
        "error_user@playground.example.com",
        "Erin",
        "Wells",
        "+1-555-0105",
        persona="error_user",
    ),
    UserSeed(
        "visual_user",
        "visual_user@playground.example.com",
        "Vivian",
        "Hale",
        "+1-555-0106",
        persona="visual_user",
    ),
    UserSeed(
        "admin_user",
        "admin_user@playground.example.com",
        "Adrian",
        "Stone",
        "+1-555-0100",
        roles=("admin",),
        persona="admin_user",
        password="admin",
    ),
    # Back-office staff
    UserSeed(
        "support_user",
        "support_user@playground.example.com",
        "Sofia",
        "Ramirez",
        "+1-555-0107",
        roles=("support",),
    ),
    # Regular customers
    UserSeed("olivia_martin", "olivia.martin@example.com", "Olivia", "Martin", "+1-555-0111"),
    UserSeed("noah_kim", "noah.kim@example.com", "Noah", "Kim", "+1-555-0112"),
    UserSeed("emma_garcia", "emma.garcia@example.com", "Emma", "Garcia", "+1-555-0113"),
    UserSeed("liam_oconnor", "liam.oconnor@example.com", "Liam", "O'Connor", "+44-20-7946-0114"),
    UserSeed("sophia_nguyen", "sophia.nguyen@example.com", "Sophia", "Nguyen", "+1-555-0115"),
    UserSeed("mason_brown", "mason.brown@example.com", "Mason", "Brown", None),
    UserSeed("ava_wilson", "ava.wilson@example.com", "Ava", "Wilson", "+49-30-901820-17"),
    UserSeed("ethan_davis", "ethan.davis@example.com", "Ethan", "Davis", "+1-555-0118", is_active=False),
]


# --------------------------------------------------------------------------- #
# Addresses: username -> list of addresses (first is the default)
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class AddressSeed:
    label: str
    line1: str
    city: str
    postal_code: str
    country: str
    state: str | None = None
    line2: str | None = None
    delivery_instructions: str | None = None


ADDRESSES: dict[str, list[AddressSeed]] = {
    "standard_user": [
        AddressSeed("Home", "742 Evergreen Terrace", "Springfield", "62704", "US", state="IL"),
        AddressSeed(
            "Office",
            "100 Market Street",
            "San Francisco",
            "94105",
            "US",
            state="CA",
            line2="Suite 400",
            delivery_instructions="Leave with reception.",
        ),
    ],
    "locked_out_user": [AddressSeed("Home", "12 Lockhart Lane", "Portland", "97201", "US", state="OR")],
    "problem_user": [AddressSeed("Home", "55 Glitch Avenue", "Austin", "73301", "US", state="TX")],
    "performance_glitch_user": [AddressSeed("Home", "8 Slowpoke Road", "Denver", "80202", "US", state="CO")],
    "error_user": [AddressSeed("Home", "500 Exception Blvd", "Seattle", "98101", "US", state="WA")],
    "visual_user": [AddressSeed("Home", "3 Pixel Court", "Miami", "33101", "US", state="FL")],
    "olivia_martin": [
        AddressSeed("Home", "221 Baker Street", "Boston", "02108", "US", state="MA"),
        AddressSeed("Parents", "19 Maple Drive", "Hartford", "06103", "US", state="CT"),
    ],
    "noah_kim": [
        AddressSeed("Home", "88 Lake Shore Drive", "Chicago", "60611", "US", state="IL", line2="Apt 12B")
    ],
    "emma_garcia": [AddressSeed("Home", "1600 Sunset Blvd", "Los Angeles", "90028", "US", state="CA")],
    "liam_oconnor": [AddressSeed("Home", "10 Downing Lane", "London", "SW1A 2AA", "GB")],
    "sophia_nguyen": [AddressSeed("Home", "77 Peachtree Street", "Atlanta", "30303", "US", state="GA")],
    "mason_brown": [AddressSeed("Home", "4 Prairie Road", "Omaha", "68102", "US", state="NE")],
    "ava_wilson": [
        AddressSeed("Home", "Unter den Linden 5", "Berlin", "10117", "DE"),
        AddressSeed(
            "Work",
            "Friedrichstrasse 43",
            "Berlin",
            "10969",
            "DE",
            delivery_instructions="Ring the bell for Wilson, 3rd floor.",
        ),
    ],
    "ethan_davis": [AddressSeed("Home", "9 Harbor View", "San Diego", "92101", "US", state="CA")],
}


# --------------------------------------------------------------------------- #
# Historical orders
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class OrderItemSeed:
    sku: str
    quantity: int
    unit_price: str | None = None  # purchase-time price if it differs from today's price


@dataclass(frozen=True)
class OrderSeed:
    username: str
    day: int  # days after BASE_DATE
    status: str
    payment_method: str
    payment_status: str
    items: tuple[OrderItemSeed, ...]
    address_index: int = 0
    card_last4: str | None = None
    failure_reason: str | None = None
    cancel_reason: str | None = None
    notes: str | None = None


ORDERS: list[OrderSeed] = [
    OrderSeed(
        "ethan_davis", 5, "delivered", "card", "captured", (OrderItemSeed("ELE-001", 1),), card_last4="4242"
    ),
    OrderSeed(
        "standard_user",
        10,
        "delivered",
        "card",
        "captured",
        (OrderItemSeed("AUD-001", 1, unit_price="99.99"), OrderItemSeed("SPO-004", 2)),
        card_last4="4242",
    ),
    OrderSeed(
        "olivia_martin",
        15,
        "delivered",
        "card",
        "captured",
        (OrderItemSeed("WEA-001", 1), OrderItemSeed("ACC-004", 1)),
        card_last4="4444",
    ),
    OrderSeed(
        "noah_kim",
        20,
        "delivered",
        "card",
        "captured",
        (OrderItemSeed("SPO-001", 1), OrderItemSeed("SPO-002", 1), OrderItemSeed("CLO-004", 2)),
        card_last4="1881",
    ),
    OrderSeed(
        "locked_out_user",
        25,
        "delivered",
        "card",
        "captured",
        (OrderItemSeed("SPO-002", 1),),
        card_last4="4242",
    ),
    OrderSeed(
        "emma_garcia",
        30,
        "delivered",
        "paypal",
        "captured",
        (OrderItemSeed("HOM-002", 1), OrderItemSeed("HOM-004", 2)),
    ),
    OrderSeed(
        "problem_user", 40, "delivered", "card", "captured", (OrderItemSeed("ACC-001", 1),), card_last4="4242"
    ),
    OrderSeed(
        "standard_user",
        45,
        "delivered",
        "paypal",
        "captured",
        (OrderItemSeed("BOO-001", 1), OrderItemSeed("BOO-002", 3)),
    ),
    OrderSeed(
        "performance_glitch_user",
        55,
        "delivered",
        "card",
        "captured",
        (OrderItemSeed("ELE-002", 1),),
        card_last4="4242",
    ),
    OrderSeed(
        "liam_oconnor",
        60,
        "delivered",
        "card",
        "captured",
        (OrderItemSeed("AUD-002", 2),),
        address_index=0,
        card_last4="5556",
    ),
    OrderSeed(
        "sophia_nguyen",
        75,
        "delivered",
        "card",
        "captured",
        (OrderItemSeed("CLO-001", 3, unit_price="19.99"), OrderItemSeed("ACC-002", 1)),
        card_last4="4444",
    ),
    OrderSeed(
        "error_user", 80, "delivered", "card", "captured", (OrderItemSeed("CLO-003", 1),), card_last4="4242"
    ),
    OrderSeed(
        "olivia_martin",
        90,
        "processing",
        "card",
        "captured",
        (OrderItemSeed("HOM-001", 1),),
        address_index=1,
        card_last4="4444",
        notes="Gift for my parents, please include a gift receipt.",
    ),
    OrderSeed("visual_user", 95, "delivered", "paypal", "captured", (OrderItemSeed("ACC-003", 1),)),
    OrderSeed(
        "mason_brown", 100, "delivered", "card", "captured", (OrderItemSeed("SPO-003", 1),), card_last4="0005"
    ),
    OrderSeed(
        "standard_user",
        120,
        "shipped",
        "card",
        "captured",
        (OrderItemSeed("ELE-004", 1),),
        address_index=1,
        card_last4="4242",
    ),
    OrderSeed(
        "ava_wilson",
        130,
        "delivered",
        "card",
        "captured",
        (OrderItemSeed("HOM-007", 1), OrderItemSeed("HOM-005", 1)),
        card_last4="4242",
    ),
    OrderSeed(
        "noah_kim", 150, "refunded", "card", "refunded", (OrderItemSeed("ELE-003", 1),), card_last4="1881"
    ),
    OrderSeed(
        "standard_user",
        200,
        "cancelled",
        "card",
        "refunded",
        (OrderItemSeed("HOM-003", 1),),
        card_last4="4242",
        cancel_reason="Ordered by mistake.",
    ),
    OrderSeed(
        "mason_brown",
        250,
        "cancelled",
        "card",
        "refunded",
        (OrderItemSeed("WEA-002", 1),),
        card_last4="0005",
        cancel_reason="Found a better price elsewhere.",
    ),
    OrderSeed(
        "emma_garcia",
        300,
        "confirmed",
        "card",
        "authorized",
        (OrderItemSeed("CLO-002", 1),),
        card_last4="4444",
    ),
    OrderSeed(
        "liam_oconnor",
        310,
        "payment_failed",
        "card",
        "failed",
        (OrderItemSeed("ELE-006", 1),),
        card_last4="0002",
        failure_reason="Card declined: insufficient funds.",
    ),
    OrderSeed(
        "sophia_nguyen",
        320,
        "pending",
        "cash_on_delivery",
        "pending",
        (OrderItemSeed("BOO-003", 2), OrderItemSeed("ACC-005", 1)),
    ),
    OrderSeed(
        "ava_wilson", 330, "shipped", "paypal", "captured", (OrderItemSeed("AUD-003", 1),), address_index=1
    ),
]


# --------------------------------------------------------------------------- #
# Reviews (only for products the reviewer actually received)
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class ReviewSeed:
    username: str
    sku: str
    rating: int
    title: str
    body: str
    status: str = "published"


REVIEWS: list[ReviewSeed] = [
    ReviewSeed(
        "standard_user",
        "AUD-001",
        5,
        "Best headphones I've owned",
        "Noise cancellation is excellent and the battery easily lasts a week of commuting.",
    ),
    ReviewSeed(
        "standard_user",
        "SPO-004",
        4,
        "Keeps water ice cold",
        "Great bottle. A little heavy when full, but it really does keep drinks cold all day.",
    ),
    ReviewSeed(
        "standard_user",
        "BOO-001",
        5,
        "Every tester should read this",
        "Clear explanations of test design techniques with practical automation advice.",
    ),
    ReviewSeed(
        "olivia_martin",
        "WEA-001",
        4,
        "Great watch, average app",
        "The watch itself is great and the battery is impressive. The companion app could be better.",
    ),
    ReviewSeed(
        "olivia_martin",
        "ACC-004",
        3,
        "Does the job",
        "Protects the phone well but the matte finish picks up marks quickly.",
    ),
    ReviewSeed(
        "noah_kim",
        "SPO-001",
        5,
        "Super comfortable",
        "Ran a half marathon in these on day two. No blisters and great cushioning.",
    ),
    ReviewSeed(
        "noah_kim", "SPO-002", 4, "Good grip", "Doesn't slip even during hot yoga. Slight smell at first."
    ),
    ReviewSeed("noah_kim", "CLO-004", 5, "Warm and comfy", "Best hiking socks I have tried. Buying more."),
    ReviewSeed(
        "noah_kim",
        "ELE-003",
        2,
        "Arrived damaged",
        "The housing was cracked out of the box. Returned it; the refund was quick.",
    ),
    ReviewSeed(
        "emma_garcia", "HOM-002", 5, "Razor sharp", "Beautiful set, very sharp and the block looks great."
    ),
    ReviewSeed(
        "emma_garcia", "HOM-004", 4, "Easy setup", "Paired with my phone in a minute. Colours are vivid."
    ),
    ReviewSeed(
        "liam_oconnor",
        "AUD-002",
        4,
        "Brilliant bass",
        "Proper bass for the size. Case is a bit bulky for small pockets.",
        status="pending",
    ),
    ReviewSeed("sophia_nguyen", "CLO-001", 4, "Soft and fits well", "Washes well with no shrinking so far."),
    ReviewSeed(
        "sophia_nguyen",
        "ACC-002",
        2,
        "TERRIBLE!!! DO NOT BUY!!!",
        "Contains promotional links and abusive language; removed by moderation.",
        status="rejected",
    ),
    ReviewSeed(
        "mason_brown",
        "SPO-003",
        5,
        "Perfect day pack",
        "Fits everything for a full-day hike. The rain cover saved me twice.",
    ),
    ReviewSeed(
        "ava_wilson",
        "HOM-007",
        3,
        "Comfortable but bulky",
        "Helps my back, but it's thicker than expected and raises me too high for my desk.",
    ),
    ReviewSeed("ava_wilson", "HOM-005", 5, "So cosy", "Lovely chunky knit, perfect for winter evenings."),
    ReviewSeed(
        "problem_user",
        "ACC-001",
        1,
        "Zipper broke",
        "The main zipper broke after two weeks. Customer service was helpful though.",
    ),
    ReviewSeed("ethan_davis", "ELE-001", 4, "Great value tablet", "Fast enough for streaming and reading."),
    ReviewSeed(
        "visual_user", "ACC-003", 5, "Slim and stylish", "Holds six cards and still fits a front pocket."
    ),
]


# --------------------------------------------------------------------------- #
# Return requests: (username, order day, sku) identifies the order item
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class ReturnSeed:
    username: str
    order_day: int
    sku: str
    quantity: int
    reason: str
    status: str
    comment: str
    resolution_note: str | None = None
    refund_full_order: bool = False


RETURNS: list[ReturnSeed] = [
    ReturnSeed(
        "noah_kim",
        150,
        "ELE-003",
        1,
        "damaged",
        "refunded",
        "Camera housing was cracked when I opened the box.",
        resolution_note="Damage confirmed on receipt. Full refund issued.",
        refund_full_order=True,
    ),
    ReturnSeed(
        "standard_user", 45, "BOO-002", 1, "no_longer_needed", "requested", "Ordered one notebook too many."
    ),
    ReturnSeed(
        "olivia_martin",
        15,
        "ACC-004",
        1,
        "not_as_described",
        "rejected",
        "The colour is darker than on the website.",
        resolution_note="Return window of 30 days had expired.",
    ),
    ReturnSeed(
        "ava_wilson",
        130,
        "HOM-007",
        1,
        "wrong_item",
        "approved",
        "Received the standard cushion instead of the cooling-gel version.",
        resolution_note="Approved. Prepaid return label sent by email.",
    ),
]


# --------------------------------------------------------------------------- #
# Carts: an abandoned-looking active cart for one customer.
# standard_user deliberately starts with an EMPTY cart so tests are predictable.
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class CartSeed:
    username: str
    items: tuple[tuple[str, int], ...] = field(default_factory=tuple)


CARTS: list[CartSeed] = [
    CartSeed("olivia_martin", (("AUD-004", 1), ("CLO-001", 2))),
]

CARD_BRANDS = {
    "4242": "visa",
    "4444": "mastercard",
    "5556": "visa",
    "1881": "visa",
    "0005": "amex",
    "0002": "visa",
}


def price(value: str) -> Decimal:
    return Decimal(value)
