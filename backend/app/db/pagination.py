"""Offset pagination for SELECT statements."""

import math
from typing import Any

from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session


def paginate(db: Session, stmt: Select[Any], page: int, page_size: int, *, scalars: bool = True) -> dict:
    """Run ``stmt`` for one page and return the fields of ``schemas.common.Page``.

    ``stmt`` must already have a deterministic ORDER BY (always end with a primary key),
    otherwise rows can move between pages.
    """
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    paged = stmt.limit(page_size).offset((page - 1) * page_size)
    rows = db.scalars(paged).unique().all() if scalars else db.execute(paged).unique().all()
    return {
        "items": list(rows),
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": math.ceil(total / page_size) if total else 0,
    }
