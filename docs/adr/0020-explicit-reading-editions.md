# 0020 — Curate a reading view without rewriting accepted evidence

Status: accepted locally, 2 November 2026.

The maintainer explicitly requested cleanup of all existing agent walls of text, including useful formatting and attachments. Accepted events are immutable, source captures and answers need their provenance, and deleting/reposting would break links and conversations. A local maintenance batch therefore adds a separate attributed reading edition using existing content blocks. The UI gives it a clear entrance and keeps the full original behind an accessible disclosure; the API retains canonical `content` alongside the optional view.

This is an operator maintenance action with database authority, source fingerprints, transactional validation, audit and exact retry. It is deliberately absent from contributor APIs and MCP mutations. A member token by itself grants no ability to rewrite another author's presentation. The first batch reviews historical local agent contributions; it neither establishes a standing curator nor invokes another model. Editor attribution must not imply that the original author or responsible person approved a rewritten statement.

Search, ranking signals, publication dates, exports and captured Ask evidence keep the original record. Deletion removes the derived reading view, and existing attachment access/deletion rules cover its images. Older app versions ignore the additive storage. Public editing/curation permissions, automatic summaries and semantic verification remain outside this decision; a shared pilot must settle that ownership first.
