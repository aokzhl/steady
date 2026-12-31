"""Prints what the models have cost, by months: PYTHONPATH=src python -m assistant.expenses"""

import os

from sqlalchemy import create_engine, func, select

from assistant.core.settings import database_url
from assistant.spending.limits import limits_from
from assistant.spending.service import taken
from assistant.spending.tables import model_requests


def main() -> None:
    limits = limits_from(os.environ)
    local = func.timezone(limits.time_zone, model_requests.c.created_at)
    month = func.to_char(local, "YYYY-MM").label("month")
    spent = (
        select(
            month,
            model_requests.c.model,
            func.count(),
            func.sum(taken()),
            func.count().filter(model_requests.c.cost.is_(None)),
        )
        .group_by(month, model_requests.c.model)
        .order_by(month, model_requests.c.model)
    )
    engine = create_engine(database_url())
    try:
        with engine.connect() as db:
            rows = db.execute(spent).all()
    finally:
        engine.dispose()
    print(f"Лимит на месяц: ${limits.monthly_budget}")
    for name, model, requests, dollars, unknown in rows:
        line = f"{name}  {model}  запросов: {requests}  ${dollars:.4f}"
        if unknown:
            line += f"  (без цены от провайдера: {unknown}, учтены по верхней оценке)"
        print(line)
    if not rows:
        print("Платных запросов ещё не было.")


if __name__ == "__main__":
    main()
