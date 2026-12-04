"""Small text helpers."""


def slugify(value: str) -> str:
    """'Nova 10" Tablet' -> 'nova-10-tablet'."""
    cleaned = "".join(ch.lower() if ch.isalnum() else "-" for ch in value)
    return "-".join(part for part in cleaned.split("-") if part)
