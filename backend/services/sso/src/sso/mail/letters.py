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
