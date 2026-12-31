from typing import Annotated

from fastapi import Depends, Request

from assistant.spending.service import Spending


def spending_service(request: Request) -> Spending:
    return request.app.state.spending


SpendingService = Annotated[Spending, Depends(spending_service)]
