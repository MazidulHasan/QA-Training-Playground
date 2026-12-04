"""Simulated payment provider. No real money moves, and no card data is stored.

Test cards (any future expiry date, any 3-digit CVC):

=====================  =======================================
Card number            Result
=====================  =======================================
4242 4242 4242 4242    Approved (Visa)
5555 5555 5555 4444    Approved (Mastercard)
3782 822463 10005      Approved (Amex)
4000 0000 0000 0002    Declined: generic decline
4000 0000 0000 9995    Declined: insufficient funds
4000 0000 0000 0069    Declined: expired card
4000 0000 0000 0127    Declined: incorrect CVC
any other valid number Approved
=====================  =======================================

Numbers that fail the Luhn check, or an expiry date in the past, are rejected as
validation errors (HTTP 422) before any order is created.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from app.core.errors import AppError
from app.schemas.order import CardDetails

DECLINES = {
    "4000000000000002": "Card declined.",
    "4000000000009995": "Card declined: insufficient funds.",
    "4000000000000069": "Card declined: the card has expired.",
    "4000000000000127": "Card declined: incorrect CVC.",
}


@dataclass(frozen=True)
class PaymentResult:
    approved: bool
    reference: str
    card_brand: str | None = None
    card_last4: str | None = None
    failure_reason: str | None = None


def luhn_valid(number: str) -> bool:
    digits = [int(d) for d in number]
    checksum = 0
    for index, digit in enumerate(reversed(digits)):
        if index % 2 == 1:
            digit *= 2
            if digit > 9:
                digit -= 9
        checksum += digit
    return checksum % 10 == 0


def card_brand(number: str) -> str:
    if number.startswith("4"):
        return "visa"
    if number[:2] in {"51", "52", "53", "54", "55"} or number.startswith("2"):
        return "mastercard"
    if number[:2] in {"34", "37"}:
        return "amex"
    return "card"


def _reference() -> str:
    return f"PAY-{uuid.uuid4().hex[:16].upper()}"


def validate_card(card: CardDetails) -> str:
    """Return the normalised number or raise a 422 validation error."""
    number = card.number.replace(" ", "")
    if not 12 <= len(number) <= 19 or not luhn_valid(number):
        raise AppError(
            "The card number is invalid.",
            code="INVALID_CARD_NUMBER",
            status_code=422,
            details=[{"field": "payment.card.number", "message": "Card number failed validation"}],
        )
    now = datetime.now(UTC)
    if (card.expiry_year, card.expiry_month) < (now.year, now.month):
        raise AppError(
            "The card has expired.",
            code="CARD_EXPIRED",
            status_code=422,
            details=[{"field": "payment.card.expiry_year", "message": "Expiry date is in the past"}],
        )
    expected_cvc_length = 4 if number[:2] in {"34", "37"} else 3  # Amex uses 4 digits
    if len(card.cvc) != expected_cvc_length:
        raise AppError(
            "The security code is invalid.",
            code="INVALID_CVC",
            status_code=422,
            details=[{"field": "payment.card.cvc", "message": "Amex uses 4 digits, other cards 3"}],
        )
    return number


def charge_card(card: CardDetails) -> PaymentResult:
    number = validate_card(card)
    brand, last4 = card_brand(number), number[-4:]
    if number in DECLINES:
        return PaymentResult(False, _reference(), brand, last4, DECLINES[number])
    return PaymentResult(True, _reference(), brand, last4)


def charge_paypal() -> PaymentResult:
    return PaymentResult(True, _reference())
