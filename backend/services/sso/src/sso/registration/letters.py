from html import escape
from uuid import UUID

from sso.mail.transports import Letter


def compose(
    id: UUID, to: str, subject: str, *paragraphs: str, code: str = ""
) -> Letter:
    first, *rest = paragraphs
    text = [first, *([code] if code else []), *rest]
    html = [f"<p>{escape(first)}</p>"]
    if code:
        html.append(
            '<p style="font-size:28px;font-weight:600;letter-spacing:6px">'
            + code
            + "</p>"
        )
    html += [f"<p>{escape(paragraph)}</p>" for paragraph in rest]
    return Letter(
        id=id,
        to=to,
        subject=subject,
        text="\n\n".join(text) + "\n",
        html='<!doctype html><html lang="ru"><body>' + "".join(html) + "</body></html>",
    )


def confirmation_letter(id: UUID, to: str, code: str) -> Letter:
    return compose(
        id,
        to,
        "Подтвердите email в Steady",
        "Введите этот код в Steady, чтобы подтвердить email:",
        "Код действует 15 минут.",
        "Если вы не создавали аккаунт в Steady, ничего не делайте и никому не сообщайте код.",
        code=code,
    )


def account_exists_letter(id: UUID, to: str) -> Letter:
    return compose(
        id,
        to,
        "У вас уже есть аккаунт Steady",
        "Кто-то попытался создать аккаунт Steady с этим email, но аккаунт уже есть. "
        "В нём ничего не изменилось.",
        "Если это были вы, войдите в Steady или задайте новый пароль: «Войти» → «Забыли пароль?».",
        "Если это были не вы, ничего делать не нужно.",
    )


def reset_letter(id: UUID, to: str, code: str) -> Letter:
    return compose(
        id,
        to,
        "Восстановление пароля Steady",
        "Введите этот код в Steady, чтобы задать новый пароль:",
        "Код действует 15 минут. После смены пароля на других устройствах нужно будет войти снова.",
        "Если вы не запрашивали восстановление, ничего не делайте и никому не сообщайте код: "
        "без него ничего не изменится.",
        code=code,
    )
