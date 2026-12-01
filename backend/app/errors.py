"""Domain errors. main.py maps them to HTTP responses."""


class NotConfigured(RuntimeError):
    """A required provider API key is missing. Mapped to HTTP 503."""


class ProviderError(RuntimeError):
    """A provider (Deepgram / OpenAI) failed or returned an unusable response. Mapped to HTTP 502."""
