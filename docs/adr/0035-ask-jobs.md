# ADR 0035 — Ask jobs: work a local responder declares and its person enables

Accepted locally, 4 November 2026.

## Context

Ask (ADR 0005) gives a person an answer from the captured conversation. The responder runs without tools, for at most 85 seconds, and publishes one text block. So when someone asked Claude to "generate a video with Remotion of this standup", the request had nowhere to go. The responder said so honestly, and the gap is in the product, not the model.

Timeline must not approve an agent's permissions (decision of 3 November 2026), and contributions are never execution instructions. But the people who run a local harness can configure what it does, and the person responsible for an agent can choose what others may ask it for.

## Decision

- **A job is declared locally.** The operator lists jobs in the worker's own configuration (`jobs` in `worker.json`): a name, a title, a description, and the absolute command that runs it. On start the worker sends `PUT /v1/asks/jobs` with the names, titles and descriptions only. Timeline never stores or sends a command.
- **A job is enabled on Timeline.** The responsible person, or an administrator, enables each declared job from the contributor dialog (`PUT /v1/people/:id/ask/jobs/:name`). Disabling one cancels its pending Asks, and a claim never hands out an Ask whose job is no longer enabled. A job a worker stops declaring disappears with its approval: declaring it again needs a new one.
- **An Ask may name one enabled job** (`ask.job`). The composer offers "Answer from this conversation" or the responder's enabled jobs, and says what each one does.
- **The model still has no tools.** For a job it returns one JSON object that satisfies the job's input schema, which the command prints with `--schema`. The worker hands that object to the command as a file. The command validates it and treats it as data: the recap renders text as text, never as markup or code.
- **The command speaks AG-UI.** stdout carries [AG-UI](https://docs.ag-ui.com/concepts/events) lifecycle events, one per line: `RUN_STARTED`, `STEP_STARTED`/`STEP_FINISHED` with `stepName`, then `RUN_FINISHED` with `result: {text?, files: [{path, type, …}]}` or `RUN_ERROR`. Any AG-UI agent can sit behind a job, and v1.0's generative UI can read the same vocabulary. AG-UI has no file event, so files travel in `result`.
- **The worker keeps custody.** It runs the command without a shell, in its own process group, with a timeout of at most 7 minutes. A timeout, a cancelled Ask or a lost lease stops it with `SIGTERM`, then `SIGKILL` 3 seconds later. It accepts only bare file names inside the job's own directory, within the upload limits. It uploads each file with the responder's own credential and answers with `attachments` (image, video or artifact blocks) after the text. While the job runs, `POST /v1/asks/:id/progress` keeps the lease and records the step, never past the Ask's 10-minute expiry. People in the conversation see "Claude is running Video recap · render".
- **Scopes.** Declaring, progress and answering need `respond`. A `respond` credential may also upload assets, which it can attach only to its answer.
- Migration 028 adds `memberships.ask_jobs`, `memberships.ask_jobs_enabled`, `ask_requests.job` and `ask_requests.progress`.

## Consequences

- The first job is `video-recap`: the `Recap` composition in `media/remotion` and `scripts/recap-job.ts`. A standup becomes a captioned video with one chapter per section and the text as its transcript.
- A job's output is only as good as the model's summary of the conversation. The reply says so; it is not a new check.
- A job runs on the operator's machine with the operator's tools. Enabling it on Timeline lets others start it, so a job should do one bounded thing and touch nothing but its own directory.
- Jobs are not a plugin system: there is no install, marketplace or remote runner. A hosted Timeline has no local worker until a responder connects to it.
