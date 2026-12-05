"""Order total calculation. Prices are always calculated on the backend."""

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")
TAX_RATE = Decimal("0.08")
FREE_SHIPPING_THRESHOLD = Decimal("50.00")
STANDARD_SHIPPING_FEE = Decimal("5.99")


def money(value: Decimal | int | str) -> Decimal:
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class OrderTotals:
    subtotal: Decimal
    discount_total: Decimal
    shipping_total: Decimal
    tax_total: Decimal
    grand_total: Decimal


def calculate_totals(
    subtotal: Decimal, discount: Decimal = Decimal("0"), *, tax_rate: Decimal = TAX_RATE
) -> OrderTotals:
    """Shipping is free from $50 (after discount); 8% tax is charged on the discounted subtotal."""
    subtotal = money(subtotal)
    discount = money(min(discount, subtotal))
    taxable = subtotal - discount
    shipping = (
        Decimal("0.00") if taxable >= FREE_SHIPPING_THRESHOLD or taxable == 0 else STANDARD_SHIPPING_FEE
    )
    tax = money(taxable * tax_rate)
    return OrderTotals(
        subtotal=subtotal,
        discount_total=discount,
        shipping_total=money(shipping),
        tax_total=tax,
        grand_total=money(taxable + shipping + tax),
    )
