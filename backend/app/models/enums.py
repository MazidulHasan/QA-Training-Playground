"""Domain value sets.

They are stored as VARCHAR columns guarded by CHECK constraints (see
``check_in``), which keeps them readable in SQL and easy to evolve.
"""

from enum import StrEnum


class Persona(StrEnum):
    STANDARD = "standard_user"
    LOCKED_OUT = "locked_out_user"
    PROBLEM = "problem_user"
    PERFORMANCE_GLITCH = "performance_glitch_user"
    ERROR = "error_user"
    VISUAL = "visual_user"
    ADMIN = "admin_user"


class RoleName(StrEnum):
    CUSTOMER = "customer"
    SUPPORT = "support"
    ADMIN = "admin"


class CartStatus(StrEnum):
    ACTIVE = "active"
    CONVERTED = "converted"
    ABANDONED = "abandoned"


class OrderStatus(StrEnum):
    PENDING = "pending"  # awaiting payment (e.g. cash on delivery)
    PAYMENT_FAILED = "payment_failed"  # payment declined; not a successful order
    CONFIRMED = "confirmed"  # paid, waiting to be processed
    PROCESSING = "processing"
    SHIPPED = "shipped"
    DELIVERED = "delivered"
    CANCELLED = "cancelled"
    REFUNDED = "refunded"


class PaymentMethod(StrEnum):
    CARD = "card"
    PAYPAL = "paypal"
    CASH_ON_DELIVERY = "cash_on_delivery"


class PaymentStatus(StrEnum):
    PENDING = "pending"
    AUTHORIZED = "authorized"
    CAPTURED = "captured"
    FAILED = "failed"
    REFUNDED = "refunded"


class ReviewStatus(StrEnum):
    PUBLISHED = "published"
    PENDING = "pending"
    REJECTED = "rejected"


class ReturnReason(StrEnum):
    DAMAGED = "damaged"
    WRONG_ITEM = "wrong_item"
    NOT_AS_DESCRIBED = "not_as_described"
    NO_LONGER_NEEDED = "no_longer_needed"
    OTHER = "other"


class ReturnStatus(StrEnum):
    REQUESTED = "requested"
    APPROVED = "approved"
    REJECTED = "rejected"
    RECEIVED = "received"
    REFUNDED = "refunded"


class NotificationType(StrEnum):
    ORDER = "order"
    PAYMENT = "payment"
    RETURN = "return"
    REVIEW = "review"
    ACCOUNT = "account"
    SYSTEM = "system"


def check_in(column: str, values: type[StrEnum]) -> str:
    """Build a SQL ``CHECK`` expression restricting ``column`` to an enum's values."""
    allowed = ", ".join(f"'{member.value}'" for member in values)
    return f"{column} IN ({allowed})"
