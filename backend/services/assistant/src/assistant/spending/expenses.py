from collections.abc import Sequence

from sqlalchemy import Connection, Row, func, select

from assistant.spending.service import taken
from assistant.spending.tables import model_requests


def by_months(db: Connection, time_zone: str) -> Sequence[Row]:
    """The month, the model, its requests, their dollars, and how many of them the provider has told no cost of."""
    local = func.timezone(time_zone, model_requests.c.created_at)
    month = func.to_char(local, "YYYY-MM").label("month")
    return db.execute(
        select(
            month,
            model_requests.c.model,
            func.count(),
            func.sum(taken()),
            func.count().filter(model_requests.c.cost.is_(None)),
        )
        .group_by(month, model_requests.c.model)
        .order_by(month, model_requests.c.model)
    ).all()
