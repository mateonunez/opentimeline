# ADR 0001 — A shared event feature behind HTTP, MCP and Next.js

Status: implemented for the local pilot, 28 October 2026.

The maintainer chose Next.js, Fastify, shadcn-style components, a pnpm monorepo, release-please and reusable CI. The accepted design study supplies the foundation tokens and interaction direction. An existing Fastify service supplies the backend composition reference.

The first implementation has `apps/web`, `apps/api`, `apps/mcp` and `packages/events`. The events package owns one content profile, authorization-dependent service operations, persistence and migrations. MCP calls HTTP, so the API remains the shared authority. PostgreSQL stores bounded content and re-encoded images; deployment does not require a model vendor or cloud account.

Organization-wide audiences and expiring bearer credentials make this slice runnable now. One organization is bootstrapped once. Multi-organization isolation and roles are tested; private spaces, SSO, source adapters and federation are explicitly unimplemented. Their absence is not encoded as a permanent protocol restriction.

The wider research proposed CloudEvents and optional receipt/federation profiles. This app implements a smaller JSON content profile 0.1, not that entire proposal. Do not make an interoperability claim until the exact mapping and conformance tests exist.

Development tests import TypeScript source through an explicit export condition. Deployable packages export compiled JS/declarations, avoiding runtime type-stripping in node_modules. One Biome configuration and node:test/borp/c8 own quality checks; no duplicate lint/test toolchain.

Revisit media storage at measured volume; identity before wider deployment; protocol envelopes with the first independent producer. Keep these transitions compatible with stable event and asset IDs.
