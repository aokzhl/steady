"""Prints what the models have cost, by months: PYTHONPATH=src python -m assistant.expenses"""

import os

from sqlalchemy import create_engine

from assistant.core.settings import database_url
from assistant.spending.expenses import by_months
from assistant.spending.limits import limits_from


def main() -> None:
    limits = limits_from(os.environ)
    engine = create_engine(database_url())
    try:
        with engine.connect() as db:
            rows = by_months(db, limits.time_zone)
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
