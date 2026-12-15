"""Trusted-host OpenAI-compatible LLM gateway for the isolated PR sandbox.

This process runs on the GitHub runner, outside the untrusted Docker sandbox.
It is the only component that reads the real upstream API key, and it sends that
key only to a fixed upstream URL. The sandbox authenticates with a per-run
token over HTTPS; it never receives the upstream key.

Standard library only. No request headers, bodies, tokens, or upstream response
bodies are ever logged. Upstream proxies inherited from the environment are
disabled, and upstream redirects are rejected.
"""

from __future__ import annotations

import argparse
import hmac
import ipaddress
import json
import os
import ssl
import sys
import threading
import time
import urllib.request
from collections import deque
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable
from urllib.parse import urlsplit

# The only upstream this gateway will ever contact. There is deliberately no
# environment variable or request field that can change it.
UPSTREAM_URL = "https://api.openai.com/v1/chat/completions"
CHAT_PATH = "/v1/chat/completions"
TOKEN_HEADER = "X-Gateway-Auth"

# Anything outside this set is rejected. In particular, fields that could steer
# a LiteLLM/OpenAI client to a different endpoint are never accepted.
ALLOWED_REQUEST_FIELDS = frozenset({
    "model",
    "messages",
    "max_tokens",
    "max_completion_tokens",
    "temperature",
    "top_p",
    "n",
    "stop",
    "seed",
    "tools",
    "tool_choice",
    "parallel_tool_calls",
    "response_format",
    "reasoning_effort",
    "user",
    "stream",
})

ERR_AUTH = "missing or invalid gateway token"
ERR_EXPIRED = "gateway session has expired"
ERR_PATH = "not found"
ERR_METHOD = "method not allowed"
ERR_BODY = "invalid request body"
ERR_SIZE = "request body too large"
ERR_MODEL = "model not allowed"
ERR_STREAM = "streaming is not supported"
ERR_FIELDS = "unsupported request field"
ERR_MESSAGES = "invalid messages"
ERR_LIMIT = "gateway limit exceeded"
ERR_UPSTREAM = "upstream request failed"
ERR_USAGE = "upstream usage could not be verified"

_MAX_CONFIG_BYTES = 8 * 1024 * 1024


class GatewayConfigError(ValueError):
    """Raised for invalid or unsafe gateway configuration."""


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise GatewayConfigError(f"{name} must be an integer") from exc


def _env_float(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or raw == "":
        return default
    try:
        return float(raw)
    except ValueError as exc:
        raise GatewayConfigError(f"{name} must be a number") from exc


def _env_optional_float(name: str) -> float | None:
    raw = os.getenv(name)
    if raw is None or raw == "":
        return None
    try:
        return float(raw)
    except ValueError as exc:
        raise GatewayConfigError(f"{name} must be a number") from exc


@dataclass
class GatewayConfig:
    """Validated runtime configuration. Secrets live only in ``api_key``."""

    api_key: str
    token: str
    model: str
    cert_file: str
    key_file: str
    host: str = "172.28.0.1"
    port: int = 4318
    upstream_url: str = UPSTREAM_URL
    upstream_ca_file: str | None = None
    max_body_bytes: int = 256 * 1024
    max_response_bytes: int = 4 * 1024 * 1024
    max_requests: int = 200
    rate_per_minute: int = 10
    max_input_tokens: int = 50_000
    max_output_tokens: int = 10_000
    max_total_tokens: int = 60_000
    max_cost_usd: float | None = None
    input_cost_per_token: float = 0.0
    output_cost_per_token: float = 0.0
    expires_at: float | None = None
    timeout_seconds: float = 30.0
    clock: Callable[[], float] = time.time
    monotonic: Callable[[], float] = time.monotonic

    @classmethod
    def from_env(cls) -> "GatewayConfig":
        api_key = os.getenv("LLM_API_KEY", "")
        token = os.getenv("LLM_GATEWAY_TOKEN", "")
        model = os.getenv("LLM_GATEWAY_MODEL", "")
        cert_file = os.getenv("LLM_GATEWAY_CERT_FILE", "")
        key_file = os.getenv("LLM_GATEWAY_KEY_FILE", "")
        return cls(
            api_key=api_key,
            token=token,
            model=model,
            cert_file=cert_file,
            key_file=key_file,
            host=os.getenv("LLM_GATEWAY_HOST", "172.28.0.1"),
            port=_env_int("LLM_GATEWAY_PORT", 4318),
            max_body_bytes=_env_int("LLM_GATEWAY_MAX_BODY_BYTES", 256 * 1024),
            max_response_bytes=_env_int(
                "LLM_GATEWAY_MAX_RESPONSE_BYTES", 4 * 1024 * 1024
            ),
            max_requests=_env_int("LLM_GATEWAY_MAX_REQUESTS", 200),
            rate_per_minute=_env_int("LLM_GATEWAY_RATE_PER_MINUTE", 10),
            max_input_tokens=_env_int("LLM_GATEWAY_MAX_INPUT_TOKENS", 50_000),
            max_output_tokens=_env_int("LLM_GATEWAY_MAX_OUTPUT_TOKENS", 10_000),
            max_total_tokens=_env_int("LLM_GATEWAY_MAX_TOTAL_TOKENS", 60_000),
            max_cost_usd=_env_optional_float("LLM_GATEWAY_MAX_COST_USD"),
            input_cost_per_token=_env_float(
                "LLM_GATEWAY_INPUT_COST_PER_TOKEN", 0.0
            ),
            output_cost_per_token=_env_float(
                "LLM_GATEWAY_OUTPUT_COST_PER_TOKEN", 0.0
            ),
            expires_at=_env_optional_float("LLM_GATEWAY_EXPIRES_AT"),
            timeout_seconds=_env_float("LLM_GATEWAY_TIMEOUT_SECONDS", 30.0),
        )

    def validate(self, *, require_port: bool = False) -> None:
        """Fail closed before serving anything."""
        if not isinstance(self.api_key, str) or not self.api_key:
            raise GatewayConfigError("LLM_API_KEY is required")
        if not isinstance(self.token, str) or len(self.token) < 16:
            raise GatewayConfigError("LLM_GATEWAY_TOKEN must be at least 16 characters")
        if not isinstance(self.model, str) or not self.model:
            raise GatewayConfigError("LLM_GATEWAY_MODEL is required")
        if not self.cert_file or not os.path.isfile(self.cert_file):
            raise GatewayConfigError("LLM_GATEWAY_CERT_FILE must be an existing file")
        if not self.key_file or not os.path.isfile(self.key_file):
            raise GatewayConfigError("LLM_GATEWAY_KEY_FILE must be an existing file")
        if self.upstream_ca_file is not None and not os.path.isfile(self.upstream_ca_file):
            raise GatewayConfigError("upstream CA file must be an existing file")
        try:
            address = ipaddress.ip_address(self.host)
        except ValueError as exc:
            raise GatewayConfigError("LLM_GATEWAY_HOST must be an IP address") from exc
        if not (address.is_private or address.is_loopback):
            raise GatewayConfigError("LLM_GATEWAY_HOST must be a private IP address")
        if not isinstance(self.port, int) or not 0 <= self.port <= 65535:
            raise GatewayConfigError("LLM_GATEWAY_PORT is invalid")
        if require_port and self.port == 0:
            raise GatewayConfigError("LLM_GATEWAY_PORT must be nonzero in production")

        parts = urlsplit(self.upstream_url)
        if (
            parts.scheme != "https"
            or not parts.hostname
            or parts.path != CHAT_PATH
            or parts.query
            or parts.fragment
        ):
            raise GatewayConfigError("upstream URL is invalid")

        for name, value in (
            ("max_body_bytes", self.max_body_bytes),
            ("max_response_bytes", self.max_response_bytes),
            ("max_requests", self.max_requests),
            ("rate_per_minute", self.rate_per_minute),
            ("max_input_tokens", self.max_input_tokens),
            ("max_output_tokens", self.max_output_tokens),
            ("max_total_tokens", self.max_total_tokens),
        ):
            if not isinstance(value, int) or value <= 0 or value > _MAX_CONFIG_BYTES * 16:
                raise GatewayConfigError(f"{name} is invalid")
        if self.max_body_bytes > _MAX_CONFIG_BYTES:
            raise GatewayConfigError("max_body_bytes exceeds the hard ceiling")
        if self.max_response_bytes > _MAX_CONFIG_BYTES:
            raise GatewayConfigError("max_response_bytes exceeds the hard ceiling")
        if self.timeout_seconds <= 0 or self.timeout_seconds > 300:
            raise GatewayConfigError("timeout_seconds is invalid")
        if self.input_cost_per_token < 0 or self.output_cost_per_token < 0:
            raise GatewayConfigError("token prices must be nonnegative")
        if self.max_cost_usd is not None:
            if self.max_cost_usd <= 0:
                raise GatewayConfigError("max_cost_usd must be positive")
            if self.input_cost_per_token <= 0 and self.output_cost_per_token <= 0:
                raise GatewayConfigError("cost budget requires token prices")
        if self.expires_at is not None and self.clock() >= self.expires_at:
            raise GatewayConfigError("gateway session is already expired")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Turn every upstream redirect into an error instead of following it."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001
        return None


def call_upstream(config: GatewayConfig, body: bytes) -> dict[str, Any]:
    """POST to the fixed upstream with no inherited proxy and no redirects.

    The upstream key is injected here, in the trusted process, and is never
    included in an exception message or a returned value.
    """
    handlers: list[object] = [
        urllib.request.ProxyHandler({}),
        _NoRedirect(),
    ]
    if config.upstream_ca_file:
        ca_context = ssl.create_default_context(cafile=config.upstream_ca_file)
        handlers.append(urllib.request.HTTPSHandler(context=ca_context))
    opener = urllib.request.build_opener(*handlers)
    headers = {
        "Authorization": f"Bearer {config.api_key}",
        "Content-Type": "application/json",
    }
    request = urllib.request.Request(
        config.upstream_url,
        data=body,
        headers=headers,
        method="POST",
    )
    with opener.open(request, timeout=config.timeout_seconds) as response:
        raw = response.read(config.max_response_bytes + 1)
    if len(raw) > config.max_response_bytes:
        raise RuntimeError("upstream response too large")
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        raise RuntimeError("upstream response is not an object")
    return parsed


class GatewayState:
    """Session-scoped counters; all access is protected by a lock."""

    def __init__(self, config: GatewayConfig) -> None:
        self.config = config
        self.lock = threading.Lock()
        self.request_count = 0
        self.recent_requests: deque[float] = deque()
        self.input_tokens = 0
        self.output_tokens = 0
        self.total_tokens = 0
        self.cost = 0.0


def _estimate_tokens(value: Any) -> int:
    encoded = json.dumps(value, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return max(1, (len(encoded) + 3) // 4)


def make_handler(config: GatewayConfig) -> type[BaseHTTPRequestHandler]:
    """Build a request handler bound to one validated configuration."""
    config.validate()
    state = GatewayState(config)

    class GatewayHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "TrustedLLMGateway"
        sys_version = ""

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            """Never log requests: URLs, headers and bodies may be sensitive."""
            return

        def address_string(self) -> str:
            return "-"

        def _send_json(self, status: int, payload: dict[str, Any]) -> None:
            raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(raw)
            self.close_connection = True

        def _error(self, status: int, message: str) -> None:
            self._send_json(status, {"error": {"message": message, "type": "gateway_error"}})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != CHAT_PATH:
                self._error(404, ERR_PATH)
                return
            presented = self.headers.get(TOKEN_HEADER, "")
            if not hmac.compare_digest(presented, config.token):
                self._error(401, ERR_AUTH)
                return
            if config.expires_at is not None and config.clock() >= config.expires_at:
                self._error(503, ERR_EXPIRED)
                return

            raw_length = self.headers.get("Content-Length")
            try:
                length = int(raw_length or "0")
            except ValueError:
                self._error(400, ERR_BODY)
                return
            if length <= 0 or length > config.max_body_bytes:
                self._error(413, ERR_SIZE)
                return

            raw_body = self.rfile.read(length)
            if len(raw_body) != length:
                self._error(400, ERR_BODY)
                return
            try:
                body = json.loads(raw_body)
            except (ValueError, UnicodeDecodeError):
                self._error(400, ERR_BODY)
                return
            if not isinstance(body, dict):
                self._error(400, ERR_BODY)
                return

            # Newer OpenHands SDK versions add a prompt-caching hint to every
            # request. It is not needed and not forwarded upstream; drop it
            # instead of widening the allowlist.
            body.pop("prompt_cache_key", None)

            unknown = set(body) - ALLOWED_REQUEST_FIELDS
            if unknown:
                self._error(400, ERR_FIELDS)
                return
            if body.get("model") != config.model:
                self._error(400, ERR_MODEL)
                return
            if body.get("stream") is True:
                self._error(400, ERR_STREAM)
                return
            body.pop("stream", None)
            messages = body.get("messages")
            if not isinstance(messages, list) or not messages or not all(
                isinstance(item, dict) for item in messages
            ):
                self._error(400, ERR_MESSAGES)
                return
            if body.get("n", 1) != 1:
                self._error(400, ERR_BODY)
                return

            limit_field = "max_completion_tokens" if "max_completion_tokens" in body else "max_tokens"
            requested_output = body.get(limit_field)
            if requested_output is not None:
                if (
                    not isinstance(requested_output, int)
                    or isinstance(requested_output, bool)
                    or not 1 <= requested_output <= config.max_output_tokens
                ):
                    self._error(400, ERR_LIMIT)
                    return
            else:
                requested_output = config.max_output_tokens

            estimated_input = _estimate_tokens(
                {"messages": messages, "tools": body.get("tools")}
            )

            with state.lock:
                now = config.monotonic()
                while state.recent_requests and now - state.recent_requests[0] >= 60.0:
                    state.recent_requests.popleft()
                remaining_input = config.max_input_tokens - state.input_tokens
                remaining_output = config.max_output_tokens - state.output_tokens
                remaining_total = config.max_total_tokens - state.total_tokens
                allowed_output = min(
                    requested_output,
                    remaining_output,
                    max(0, remaining_total - estimated_input),
                )
                rejected = (
                    state.request_count >= config.max_requests
                    or len(state.recent_requests) >= config.rate_per_minute
                    or estimated_input > remaining_input
                    or allowed_output <= 0
                )
                if not rejected and config.max_cost_usd is not None:
                    projection = (
                        estimated_input * config.input_cost_per_token
                        + allowed_output * config.output_cost_per_token
                    )
                    rejected = state.cost + projection > config.max_cost_usd
                if rejected:
                    self._error(429, ERR_LIMIT)
                    return
                state.request_count += 1
                state.recent_requests.append(now)

            upstream_body = dict(body)
            upstream_body[limit_field] = allowed_output
            upstream_bytes = json.dumps(
                upstream_body, separators=(",", ":"), sort_keys=True
            ).encode("utf-8")

            try:
                result = call_upstream(config, upstream_bytes)
                usage = result.get("usage")
                if not isinstance(usage, dict):
                    raise RuntimeError("usage missing")
                prompt = usage.get("prompt_tokens")
                completion = usage.get("completion_tokens")
                total = usage.get("total_tokens")
                if not all(
                    isinstance(value, int) and not isinstance(value, bool) and value >= 0
                    for value in (prompt, completion, total)
                ):
                    raise RuntimeError("usage invalid")
            except Exception:
                self._error(502, ERR_UPSTREAM)
                return

            with state.lock:
                state.input_tokens += prompt
                state.output_tokens += completion
                state.total_tokens += total
                if config.max_cost_usd is not None:
                    state.cost += (
                        prompt * config.input_cost_per_token
                        + completion * config.output_cost_per_token
                    )
                over_budget = (
                    state.input_tokens > config.max_input_tokens
                    or state.output_tokens > config.max_output_tokens
                    or state.total_tokens > config.max_total_tokens
                    or (
                        config.max_cost_usd is not None
                        and state.cost > config.max_cost_usd
                    )
                )
            if over_budget:
                self._error(429, ERR_USAGE)
                return

            self._send_json(200, result)

        def _method_not_allowed(self) -> None:
            self._error(405, ERR_METHOD)

        do_GET = _method_not_allowed
        do_HEAD = _method_not_allowed
        do_PUT = _method_not_allowed
        do_DELETE = _method_not_allowed
        do_PATCH = _method_not_allowed
        do_OPTIONS = _method_not_allowed

    return GatewayHandler


def create_server(config: GatewayConfig) -> ThreadingHTTPServer:
    """Create an HTTPS server bound only to the configured IP address."""
    config.validate()
    server = ThreadingHTTPServer((config.host, config.port), make_handler(config))
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(config.cert_file, config.key_file)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    return server


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Trusted host-side LLM gateway")
    parser.add_argument("--host", default=None)
    parser.add_argument("--port", type=int, default=None)
    args = parser.parse_args(argv)

    config = GatewayConfig.from_env()
    if config.upstream_url != UPSTREAM_URL:
        raise GatewayConfigError("upstream URL cannot be overridden")
    if args.host is not None:
        config.host = args.host
    if args.port is not None:
        config.port = args.port
    config.validate(require_port=True)

    server = create_server(config)
    print(f"Trusted LLM gateway listening on https://{config.host}:{config.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
