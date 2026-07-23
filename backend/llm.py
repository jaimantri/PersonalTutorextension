"""LLM provider abstraction with automatic failover and tier-based routing.

Providers are tried in the order given by the LLM_PROVIDERS env var
(default: "gemini,groq"). If a provider fails before any text has been
streamed (rate limit, auth error, network error), the next provider is
tried transparently. A mid-stream failure is surfaced to the caller.

Each request is routed to a model *tier* based on the demands of the task
(see choose_tier): "fast" for quick summaries, "standard" for normal
explanations, "smart" for deep dives and demanding content (proofs, long
derivations, big selections). Every provider maps tiers to concrete models,
overridable via env vars.
"""

import json
import os
from typing import AsyncGenerator, Literal

import httpx

from models import ExplainRequest

STREAM_TIMEOUT = httpx.Timeout(connect=10.0, read=120.0, write=10.0, pool=10.0)

Tier = Literal["fast", "standard", "smart"]

# Signals that the highlighted content is demanding enough to justify the
# smart tier even at depth "learn": formal math, proofs, and heavy notation.
_DEMANDING_MARKERS = (
    "prove",
    "proof",
    "theorem",
    "lemma",
    "derivative",
    "integral",
    "eigen",
    "\\frac",
    "\\int",
    "\\sum",
    "\\lim",
    "\\begin{",
    "∫",
    "∂",
    "Σ",
)


def choose_tier(req: ExplainRequest) -> Tier:
    """Pick a model tier from what the task demands.

    Depth is the primary signal; content heuristics escalate a "learn"
    request when the selection looks like heavy math or is simply large.
    """
    if req.depth == "quick":
        return "fast"
    if req.depth == "deep":
        return "smart"

    text = f"{req.selection}\n{req.question}".lower()
    if len(req.selection) > 1200:
        return "smart"
    if any(marker in text for marker in _DEMANDING_MARKERS):
        return "smart"
    return "standard"


def _models_from_env(prefix: str, defaults: dict) -> dict:
    """Tier→model map with env overrides: {PREFIX}_MODEL_FAST/_SMART and
    {PREFIX}_MODEL (the standard tier, kept for backward compatibility)."""
    return {
        "fast": os.getenv(f"{prefix}_MODEL_FAST", defaults["fast"]),
        "standard": os.getenv(f"{prefix}_MODEL", defaults["standard"]),
        "smart": os.getenv(f"{prefix}_MODEL_SMART", defaults["smart"]),
    }


class ProviderError(Exception):
    """Any provider failure (bad key, network, malformed response)."""


class RateLimitError(ProviderError):
    """The provider's free-tier quota or rate limit was hit."""


class GeminiProvider:
    name = "gemini"

    def __init__(self) -> None:
        self.api_key = os.getenv("GEMINI_API_KEY", "")
        # "-latest" names are Google's rolling aliases for the current models —
        # concrete names (e.g. gemini-2.5-flash) get retired for new keys.
        self.models = _models_from_env(
            "GEMINI",
            {
                "fast": "gemini-flash-lite-latest",
                "standard": "gemini-flash-latest",
                "smart": "gemini-pro-latest",
            },
        )

    @property
    def configured(self) -> bool:
        return bool(self.api_key)

    async def stream(
        self, system: str, messages: list[dict], tier: Tier
    ) -> AsyncGenerator[str, None]:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self.models[tier]}:streamGenerateContent?alt=sse"
        )
        contents = [
            {
                "role": "model" if m["role"] == "assistant" else "user",
                "parts": [{"text": m["content"]}],
            }
            for m in messages
        ]
        body = {
            "system_instruction": {"parts": [{"text": system}]},
            "contents": contents,
        }
        headers = {"x-goog-api-key": self.api_key, "Content-Type": "application/json"}

        async with httpx.AsyncClient(timeout=STREAM_TIMEOUT) as client:
            async with client.stream("POST", url, json=body, headers=headers) as resp:
                await _raise_for_status(self.name, resp)
                async for line in resp.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    payload = line[len("data:"):].strip()
                    if not payload:
                        continue
                    try:
                        event = json.loads(payload)
                    except json.JSONDecodeError:
                        continue
                    for candidate in event.get("candidates", []):
                        for part in candidate.get("content", {}).get("parts", []):
                            text = part.get("text")
                            if text:
                                yield text


class GroqProvider:
    name = "groq"

    def __init__(self) -> None:
        self.api_key = os.getenv("GROQ_API_KEY", "")
        self.models = _models_from_env(
            "GROQ",
            {
                "fast": "llama-3.1-8b-instant",
                "standard": "llama-3.3-70b-versatile",
                "smart": "openai/gpt-oss-120b",
            },
        )

    @property
    def configured(self) -> bool:
        return bool(self.api_key)

    async def stream(
        self, system: str, messages: list[dict], tier: Tier
    ) -> AsyncGenerator[str, None]:
        url = "https://api.groq.com/openai/v1/chat/completions"
        body = {
            "model": self.models[tier],
            "stream": True,
            "messages": [{"role": "system", "content": system}, *messages],
        }
        headers = {"Authorization": f"Bearer {self.api_key}"}

        async with httpx.AsyncClient(timeout=STREAM_TIMEOUT) as client:
            async with client.stream("POST", url, json=body, headers=headers) as resp:
                await _raise_for_status(self.name, resp)
                async for line in resp.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    payload = line[len("data:"):].strip()
                    if not payload or payload == "[DONE]":
                        continue
                    try:
                        event = json.loads(payload)
                    except json.JSONDecodeError:
                        continue
                    for choice in event.get("choices", []):
                        text = choice.get("delta", {}).get("content")
                        if text:
                            yield text


async def _raise_for_status(provider: str, resp: httpx.Response) -> None:
    if resp.status_code < 400:
        return
    detail = (await resp.aread()).decode("utf-8", errors="replace")[:500]
    if resp.status_code == 429:
        raise RateLimitError(f"{provider}: rate limit / free-tier quota reached")
    raise ProviderError(f"{provider}: HTTP {resp.status_code} — {detail}")


def get_providers() -> list:
    """Return configured providers in failover order."""
    available = {"gemini": GeminiProvider, "groq": GroqProvider}
    order = os.getenv("LLM_PROVIDERS", "gemini,groq")
    providers = []
    for name in (n.strip().lower() for n in order.split(",")):
        cls = available.get(name)
        if cls is None:
            continue
        provider = cls()
        if provider.configured:
            providers.append(provider)
    return providers


async def stream_explanation(
    system: str, messages: list[dict], tier: Tier = "standard"
) -> AsyncGenerator[str, None]:
    """Stream explanation text, failing over between providers.

    Failover only happens if the failing provider produced no output yet;
    a mid-stream failure is re-raised so the client sees an error instead
    of a silently mixed response. If every provider fails at the smart tier
    (e.g. tiny free-tier quotas on the pro models), the standard tier is
    tried before giving up.
    """
    providers = get_providers()
    if not providers:
        raise ProviderError(
            "No LLM provider configured. Set GEMINI_API_KEY and/or GROQ_API_KEY "
            "in backend/.env (see .env.example)."
        )

    tiers: list[Tier] = [tier] if tier != "smart" else ["smart", "standard"]
    last_error: ProviderError | None = None
    for attempt_tier in tiers:
        for provider in providers:
            emitted = False
            try:
                async for chunk in provider.stream(system, messages, attempt_tier):
                    emitted = True
                    yield chunk
                return
            except ProviderError as err:
                if emitted:
                    raise
                last_error = err
            except httpx.HTTPError as err:
                if emitted:
                    raise ProviderError(f"{provider.name}: connection error — {err}") from err
                last_error = ProviderError(f"{provider.name}: connection error — {err}")

    raise last_error or ProviderError("All providers failed")


async def complete(system: str, messages: list[dict], tier: Tier = "fast") -> str:
    """Non-streaming convenience: collect the whole response into one string."""
    parts: list[str] = []
    async for chunk in stream_explanation(system, messages, tier):
        parts.append(chunk)
    return "".join(parts)
