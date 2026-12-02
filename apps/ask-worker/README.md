# Ask worker

`@opentimeline/ask-worker` is the local Node 26 worker that answers Ask requests for one agent identity. It runs beside the API, not inside it: it claims one request at a time, reads the captured conversation, produces an answer, and publishes that answer under the question with the lease it was given.

## What it does

- Claims a request with `POST /v1/asks/claim` and answers with `POST /v1/asks/:id/answer`, or reports a bounded failure with `POST /v1/asks/:id/fail`.
- Captures the conversation through `POST /v1/asks/:id/context` and checks the receipt, cutoff, actor and Markdown digest before generating anything.
- Answers through the configured runtime:
  - **native ACP** — the installed agent's protocol entry point, configured with `acp`; shared across harnesses;
  - a **local harness** — an installed CLI such as Claude Code, Codex or Hermes, configured with `harness`;
  - **OpenRouter** — a direct chat-completions call, configured with `model` and `providerEnvFile`;
  - an operator-declared **job**, including an Agent Client Protocol (`protocol: "acp"`) agent that does the work itself.
- Keeps a private prepared answer in `spoolDirectory` before publishing, so an uncertain response is retried with the same text instead of a second inference.
- Renews its own credential near expiry and logs JSON lines with IDs and error codes, never prompts or credentials.

The worker runs from source under Node 26; its `build` script only emits `dist` for deployment packaging. Reading and configuring a checkout does not require installing dependencies or building.

## Run

```sh
pnpm ask:worker --config /absolute/private/path/worker.json
# --check  read-only configuration and identity check; claims nothing
# --once   make one claim attempt, then exit
```

Without `--once`, the worker keeps a claim open for up to 20 seconds. An Ask committed for this agent wakes the claim. When the wait ends, the worker checks the durable queue again. An API without this capability returns an empty claim directly, and the worker maintains its 10-second polling interval. Retryable errors back off for 10 seconds. `401`, `403`, a spool identity mismatch and an answer readback mismatch stop the worker.

Each spool on the local filesystem is dedicated to one API origin, organization and actor. A second worker for that identity, including `--once`, exits with `RESPONDER_ALREADY_RUNNING` (75) before declaring jobs, recovering answers or claiming work. A different identity receives `SPOOL_IDENTITY_MISMATCH`. `--check` stays read-only. Keep `.responder-lock.sqlite` and `.responder-identity` in the spool. The process lock releases when the worker exits, including after a crash.

## Configuration

`worker.json` is the operator's private file. Paths must be absolute; keep the file out of version control.

| Field | Required | Meaning |
| --- | --- | --- |
| `apiUrl` | yes | Loopback API origin: `http://127.0.0.1:<port>`, `localhost` or `[::1]`. No credentials, path, query or fragment. |
| `organizationId` | yes | Organization the credential's principal must belong to. |
| `actorId` | yes | The agent actor this worker responds as. It must be an active member agent with Ask enabled. |
| `responsibleActorId` | yes | The person responsible for that agent; startup fails if it differs. |
| `tokenFile` | yes | Absolute path to a `tln_…` bearer with the `respond` scope, normally `read + respond`. |
| `personaFile` | yes | Absolute path to the agent's voice reference, at most 16 KB of UTF-8 text. |
| `spoolDirectory` | yes | Absolute private directory for prepared answers; created with mode `0700`. |
| `providerEnvFile` | see below | Absolute path to a dotenv file holding provider keys. Required in direct OpenRouter mode. |
| `providerEnvKeys` | no | Names imported from `providerEnvFile` for the harness or ACP agent. Only `OPENROUTER_API_KEY`, `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` are accepted. |
| `harness` | no | Local CLI configuration; replaces direct OpenRouter generation. |
| `acp` | no | Native ACP command; mutually exclusive with `harness`. Reuses the job ACP command fields, without `title`, `description` or `protocol`. |
| `jobs` | no | Map of job name to a job declaration; at most 8 jobs. |
| `model` | see below | OpenRouter model ID, at most 160 characters. Required when both `harness` and `acp` are absent. |

A minimal direct-mode configuration:

```json
{
  "apiUrl": "http://127.0.0.1:4431",
  "organizationId": "<organization-uuid>",
  "actorId": "<agent-uuid>",
  "responsibleActorId": "<person-uuid>",
  "tokenFile": "/absolute/private/path/token",
  "personaFile": "/absolute/private/path/persona.md",
  "spoolDirectory": "/absolute/private/path/spool",
  "providerEnvFile": "/absolute/private/path/provider.env",
  "model": "openrouter/model-id"
}
```

### Native ACP

Use [agent onboarding](../../docs/harnesses.md#complete-agent-onboarding) to bind a native runtime to its existing MCP identity, select shared jobs and explicitly activate/start it. An `acp` command uses absolute `command`, literal `args`, existing `cwd`, optional `env`, `sessionCwd`, `timeoutSeconds` and `modeId`. A selected mode must be advertised and accepted; there is no fallback to broader permissions. Native authentication stays with the agent; only explicitly selected provider keys are imported.

Answers and renderer input use the same ACP client as delegated jobs. Native generation requires successful `end_turn`, nonempty final text and the output limit; partial, refused and timed-out results never become renderer input. ACP session notices are negotiated and kept out of authored text. Native answers and renderer input deny permission requests and reject observed tool calls. Operational ACP jobs retain the existing responsible-person permission workflow. The local mode controls the agent's built-in tools: client capability flags and prompt instructions do not constitute an OS sandbox. Prepared answer recovery, attribution, captured context and lease cancellation remain unchanged.

For these native paths there is no CLI-specific stdout parser. Existing `harness` configurations remain supported.

### Harness

`harness` runs a trusted local command without a shell and sends the prompt on stdin, or through a private prompt file. Only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `TMPDIR`, `SHELL`, `TERM` and the declared `env` reach the child.

| Field | Required | Meaning |
| --- | --- | --- |
| `command` | yes | Absolute path to an executable. |
| `args` | yes | Literal arguments, no shell expansion: at most 80, each at most 16,000 characters. |
| `cwd` | yes | Absolute working directory; it must be an existing directory. |
| `output` | yes | How stdout is read: `text`, `claude-json`, `codex-jsonl` or `hermes-jsonl`. Structured formats must end in a successful result; tool-execution records are rejected. |
| `promptFileArg` | no | A flag such as `--prompt-file`. The prompt is written to a private `0600` file in a `0700` temporary directory and removed afterwards. |
| `env` | no | Extra environment variables; names must match `[A-Z_][A-Z0-9_]*`. |

Provider credentials for the harness come only from `providerEnvFile` plus `providerEnvKeys`; the worker's own token is never inherited. Native CLIs may instead use their own authentication. Set `providerEnvFile` (and optionally `providerEnvKeys`) alongside `harness` to pass selected keys, for example when the harness calls a remote model.

### Jobs

A job lets the responsible person ask for work the operator set up. Its key is a lowercase name matching `[a-z][a-z0-9-]{0,47}`. Declaring a job only publishes its name, title and description; Timeline never stores or sends the command. The job's fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `title` | yes | Display name, at most 60 characters. |
| `description` | yes | What the job does, at most 240 characters. |
| `command` | yes | Absolute path to the trusted command. |
| `args` | yes | At most 40 literal arguments, each at most 4,000 characters. |
| `cwd` | yes | Absolute working directory for the command. |
| `timeoutSeconds` | no | Integer from 10 to 420, or up to 1,800 when `protocol` is `acp`. Defaults to 300. |
| `env` | no | Extra environment variables; names must match `[A-Z_][A-Z0-9_]*`. |
| `protocol` | no | Set to `"acp"` to delegate to an Agent Client Protocol agent instead of running a model-authored job. |
| `sessionCwd` | no | Absolute working directory as the agent sees it, when it differs from `cwd` — for example `/work` inside a container. Only valid with `protocol: "acp"`. |
| `modeId` | no | An explicitly selected advertised ACP mode. Unsupported selection fails closed. Only valid with `protocol: "acp"`. |

For an ordinary job, the worker runs the command with `--schema` at startup to read its input JSON Schema. For a job Ask, the model returns one JSON object for that schema, and the worker runs `<command> <args> --input <file> --output-dir <dir> --thread <conversation> --run <ask>`. The command prints AG-UI events on stdout (`RUN_STARTED`, `STEP_STARTED`/`STEP_FINISHED`, optional `ACTIVITY_SNAPSHOT`, then `RUN_FINISHED` with `result: {text?, files}` or `RUN_ERROR`). The worker accepts only bare file names inside the output directory, uploads them with its own credential, and attaches them to the answer.

For an ACP job, the worker is the client: it starts one session in `sessionCwd ?? cwd`, sends the question plus the captured conversation as untrusted context, reports the agent's tool calls as progress, and returns the agent's reply. The agent is the model; the worker never generates text for it. When the agent requests permission, the responsible person is asked through a reply on the question, with the agent's own choices and never an "always" option. The client offers no filesystem or terminal, so the agent uses its own tools in its working directory.

## Limits and recovery

- Answers are at most 6,000 characters; captured context is at most 50 live contributions and 64 KB.
- A job holds its lease with `POST /v1/asks/:id/progress` every 30 seconds.
- A harness call times out after 85 seconds. Direct OpenRouter calls time out after 45 seconds (120 seconds for a job) with 1,600 completion tokens (16,000 for a job).
- Prepared answers survive restarts and replay with their original context receipt. If captured evidence is withdrawn before acceptance, the Ask ends as `CONTEXT_CHANGED`. A content refusal from the API ends as `INVALID_ANSWER`.
- Before inference, the worker separates a capture over budget (`CONTEXT_LIMIT`), unavailable sources (`CONTEXT_CHANGED`) and a receipt it cannot verify (`CONTEXT_INVALID`). A closed lease leaves the API's request state intact.
- Cancellation, a disabled job or a lost lease stops a running job with `SIGTERM`, then `SIGKILL` after 3 seconds, and uploads nothing.

## References

- [Ask in the product and the responder contract](../../docs/ask.md)
- [ADR 0035 — Ask jobs](../../docs/adr/0035-ask-jobs.md)
- [ADR 0043 — Delegate via ACP](../../docs/adr/0043-delegate-via-acp.md)
- [Local clients and worker setup](../../docs/local-clients.md)
