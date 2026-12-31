"""Who may get the data: the settings name them, the requests go to them alone, and the consent tells of them."""

from collections.abc import Mapping
from dataclasses import dataclass

from assistant.consent.service import ConsentText, consent_to

PROVIDERS = {
    "amazon-bedrock": "Amazon",
    "azure": "Microsoft",
    "cohere": "Cohere",
    "deepinfra": "DeepInfra",
    "featherless": "Featherless",
    "google-vertex": "Google",
    "mistral": "Mistral",
    "openai": "OpenAI",
}
"""Who may get the data, by their names in OpenRouter, and what the consent calls them. Another one is added here."""


@dataclass(frozen=True)
class Providers:
    """The only ones the requests go to, whatever others OpenRouter has for the model."""

    chat: tuple[str, ...]
    fallback: tuple[str, ...]
    search: tuple[str, ...]

    @property
    def consent(self) -> ConsentText:
        """It names the ones of the second model also while there is none, and in an order that does not tell which
        is the first, so that nobody is asked again when the models change places."""
        return consent_to(
            sorted({PROVIDERS[each] for each in (*self.chat, *self.fallback)}),
            [PROVIDERS[each] for each in self.search],
        )


def _providers(environ: Mapping[str, str], name: str, default: str) -> tuple[str, ...]:
    given = (environ.get(name) or default).split(",")
    providers = tuple(dict.fromkeys(each.strip() for each in given))
    if not PROVIDERS.keys() >= set(providers):
        raise ValueError(f"{name} must be some of {', '.join(PROVIDERS)}")
    return providers


def providers_from(environ: Mapping[str, str]) -> Providers:
    return Providers(
        _providers(environ, "ASSISTANT_CHAT_PROVIDERS", "mistral"),
        _providers(environ, "ASSISTANT_FALLBACK_PROVIDERS", "cohere"),
        _providers(environ, "ASSISTANT_EMBEDDING_PROVIDERS", "cohere"),
    )
