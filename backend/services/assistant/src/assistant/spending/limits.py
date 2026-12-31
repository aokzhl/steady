from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from assistant.core.settings import number


@dataclass(frozen=True)
class Limits:
    daily_messages: int = 50
    """Of one person."""
    monthly_budget: Decimal = Decimal(20)
    """Of the whole service, in dollars."""
    time_zone: str = "Asia/Almaty"
    """Where days and months begin."""


def limits_from(environ: Mapping[str, str]) -> Limits:
    default = Limits()
    messages = number(
        environ, "ASSISTANT_DAILY_MESSAGES", Decimal(default.daily_messages)
    )
    if messages != int(messages):
        raise ValueError("ASSISTANT_DAILY_MESSAGES must be a whole number")
    time_zone = environ.get("ASSISTANT_TIME_ZONE") or default.time_zone
    try:
        ZoneInfo(time_zone)
    except (ZoneInfoNotFoundError, ValueError, OSError) as error:
        raise ValueError(
            "ASSISTANT_TIME_ZONE must be a name such as Asia/Almaty"
        ) from error
    return Limits(
        daily_messages=int(messages),
        monthly_budget=number(
            environ, "ASSISTANT_MONTHLY_BUDGET_USD", default.monthly_budget
        ),
        time_zone=time_zone,
    )
