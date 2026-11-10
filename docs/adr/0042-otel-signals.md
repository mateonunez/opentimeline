# ADR 0042 — OpenTelemetry as a system

Accepted locally, 4 November 2026.

## Context

Agents already describe their own health in OpenTelemetry, but nobody reads it unless they open a dashboard:
- **A Hermes Agent gateway:** exports gateway health, diagnostics and cron runs as spans.
- **Agent frameworks:** pydantic-ai, the Claude SDK and Microsoft Agent Framework emit GenAI `invoke_agent` spans.
- **Claude Code and Codex:** emit OTel log events, errors included.

A blocked or crashed agent only reached a person if a local watcher happened to notice it. Timeline already has a channel for this, signals with Needs you ([ADR 0031](0031-signals-and-needs-you.md)), and a sender with batching, retries and renewal (`signals:send`).

The GenAI semantic conventions are still in development, and spans can carry prompt content. Timeline is not an observability backend.

## Decision

- **One more system, no API change.** A local OTLP/HTTP receiver (`scripts/otel-signals.ts`) accepts traces and logs, in JSON or protobuf. It prints signals for `signals:send` under a `telemetry` system identity, with scopes `read` and `signal`, as the GitHub and watcher systems do.
- **One mapper.** Protobuf is decoded into the OTLP/JSON shape, so a single mapping serves both encodings. Only these become signals:
  - Hermes gateway health, error diagnostics and cron runs;
  - `invoke_agent` runs;
  - error log events.

  Everything else is dropped.
- **Metadata only.** A signal carries names, states, error classes, status codes, models and token counts. Span status messages, log bodies and other attributes are never forwarded. The signals API's leak guard still applies.
- **Conditions, not a stream.** Within a request, the latest signal per kind and subject wins. Successes close failures: a running gateway, a successful cron run, a finished agent run. Error events stay until acknowledged.

## Consequences

- Connecting an agent is configuration, not code. The harness guide lists the setting for Hermes, pydantic-ai, Claude Code and Codex.
- The receiver listens on loopback without authentication, like the other local senders; the system credential lives in `signals:send`. A shared deployment would run it next to an OTel Collector rather than expose it.
- Mapping rules follow vendors' attribute names. When those change, unmatched spans are dropped rather than misreported, and the tests pin the shapes.
