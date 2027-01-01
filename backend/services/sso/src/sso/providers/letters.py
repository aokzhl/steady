from uuid import UUID, uuid4

from sso.mail.transports import Letter
from sso.registration.letters import compose


def sign_in_code_letter(id: UUID, to: str, provider: str, code: str) -> Letter:
    return compose(
        id,
        to,
        f"Код для входа в Steady через {provider}",
        f"Введите этот код в Steady, чтобы войти через {provider}:",
        "Код действует 15 минут.",
        "Если вы не входили в Steady, ничего не делайте и никому не сообщайте код.",
        code=code,
    )


def linked_letter(to: str, provider: str, provider_email: str | None) -> Letter:
    who = f"{provider} {provider_email}" if provider_email else provider
    return compose(
        uuid4(),
        to,
        f"К аккаунту Steady привязан {provider}",
        f"Теперь в ваш аккаунт Steady можно войти через {who}.",
        "Если это были вы, ничего делать не нужно.",
        f"Если это были не вы, отвяжите {provider} в настройках аккаунта, в «Способах входа», "
        "и смените пароль.",
    )


def unlinked_letter(to: str, provider: str) -> Letter:
    return compose(
        uuid4(),
        to,
        f"{provider} отвязан от аккаунта Steady",
        f"Войти в ваш аккаунт Steady через {provider} больше нельзя. "
        "На других устройствах нужно будет войти снова.",
        "Если это были не вы, задайте новый пароль: «Войти» → «Забыли пароль?».",
    )
