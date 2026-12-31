"""Projects and labels."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, Field

from assistant.tools.common import Arguments, Cancelled

webhooks = APIRouter()

CatalogAction = Literal[
    "create_project",
    "rename_project",
    "recolor_project",
    "archive_project",
    "restore_project",
    "create_label",
    "rename_label",
    "delete_label",
]
ProjectColor = Literal[
    "studio", "personal", "learning", "violet", "rose", "teal", "amber"
]


class CatalogChange(Arguments):
    action: Annotated[
        CatalogAction,
        Field(
            description="create – создать, rename – переименовать, recolor – сменить цвет, archive – убрать проект в "
            "архив, restore – вернуть из архива, delete – удалить метку"
        ),
    ]
    id: Annotated[
        str | None,
        Field(
            max_length=200,
            description="id проекта или метки из <app_data>. Проектов в архиве там нет: для них – название. "
            "Для create не нужен",
        ),
    ] = None
    name: Annotated[
        str | None,
        Field(
            max_length=200,
            description="Название нового или новое название, как его написал человек. Только для create и rename",
        ),
    ] = None
    color: Annotated[
        ProjectColor | Literal["none"] | None,
        Field(
            description="Цвет проекта, только для create_project и recolor_project: studio – синий, personal – "
            "зелёный, learning – коричневый, violet – фиолетовый, rose – розовый, teal – бирюзовый, amber – жёлтый, "
            "none – без цвета. Других нет. Не назван – не указывай"
        ),
    ] = None


class ProposeCatalog(Arguments):
    changes: Annotated[
        list[CatalogChange],
        Field(
            min_length=1,
            max_length=50,
            description="Все изменения одной просьбы, по порядку, каждое отдельной записью",
        ),
    ]


class ChangedEntity(BaseModel):
    """A project or a label the person has changed, with the name it has now."""

    action: CatalogAction
    id: UUID
    name: str
    color: Annotated[
        ProjectColor | None,
        Field(
            description="Only of a project that is new or has another one; null is none"
        ),
    ] = None


class CatalogChanged(BaseModel):
    status: Literal["applied"]
    catalog: list[ChangedEntity]


@webhooks.post("propose_catalog", operation_id="proposeCatalog")
def propose_catalog(arguments: ProposeCatalog) -> CatalogChanged | Cancelled:
    """Предложить изменить проекты и метки: создать, переименовать, сменить цвет, убрать в архив, вернуть, удалить метку.

    Человек видит карточку, правит названия и цвет и применяет её сам.
    Проекты в Steady не удаляются. Просят удалить проект – предложи archive_project и скажи: «Проекты не удаляются, могу
    убрать его в архив: задачи сохранятся.» Метку удалить можно, задачи с ней останутся.
    Метка с тем же названием, в любом регистре, может быть только одна. Если такая уже есть, всё равно вызови функцию:
    карточка назовёт причину и даст выбрать другое название.
    Все изменения одной просьбы – в одном вызове. Названия задач меняет propose_changes.
    """
    raise NotImplementedError("The client carries it out")
