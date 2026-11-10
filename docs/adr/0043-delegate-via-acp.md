# ADR 0043 — Delegate via ACP

Accepted locally, 4 November 2026.

## Context

Ask could answer from the conversation or run an operator's job ([ADR 0035](0035-ask-jobs.md)), but it could not hand real work to an agent that uses tools. The Agent Client Protocol (ACP) is how editors drive coding agents over stdio. Its registry has been stable since March 2026, and Hermes (`hermes acp`), Claude Code and Codex all speak it. An ACP agent asks its client for permission before a tool call. GitHub, Devin and Codex each keep those requests in their own inbox.

The Ask worker had two copies of the code that launches a trusted command, one for the responder and one for jobs, with the same environment, process group, SIGTERM-then-SIGKILL and output cap.

## Decision

- **One process runner.** `runProcess` launches every trusted command: a responder, a job, or an ACP agent with stdin kept open.
- **An ACP job.** A job in the worker configuration with `protocol: "acp"` is an agent command the worker drives as an ACP client:
  1. The worker opens one session in the job's `cwd` and sends the person's question with the captured conversation. The conversation is marked as context, not instructions.
  2. It reports the agent's tool calls and plan as the Ask's progress.
  3. It answers with the agent's reply, at most 6,000 characters.

  The model has no part in this: the agent is the model. The client offers no file system or terminal; the agent uses its own tools in its working directory. The operator chooses that directory, ideally a dedicated clone or worktree.
- **Permission is an Ask to the responsible person.** When the agent asks for permission, the worker calls `POST /v1/asks/:id/permission` while it holds the Ask's live lease. That publishes a reply under the question being worked on, as an Ask to the agent's responsible person ([ADR 0039](0039-ask-a-person.md)), with the agent's choices:
  - "Always" choices are never offered, so one approval covers one call.
  - The worker polls for the choice. A reply without a choice, an expiry or the end of the job is no answer, and the call is rejected.
  - At the end the worker cancels the permission Ask it opened.

  A `read + respond` credential may open such an Ask and cancel it, and nothing else.
- **Time.** An ACP job runs within the job limit, at most 420 seconds, and its waits for permission count toward that limit.

## Consequences

- A person can delegate real work from a conversation and approve each risky step from Needs you or the story. Everything stays in one thread: the question, the permission requests, the progress and the reply.
- The agent's own credentials and tools stay with its operator. Timeline only carries the request, the decisions and the result. A person's choice is a decision on record, not a credential.
- **Longer work:** a job may declare `timeoutSeconds`, up to 1,800 seconds for an ACP job (420 for others), and the worker declares it with the job. An Ask that names the job then stays open for that run plus two minutes, instead of ten minutes.
- **First real run (a Hermes Agent gateway):**
  - **What Hermes asks about:** it asked permission only for what it classes as dangerous, a script run with `-e`/`-c`, and for file edits. Reads, `grep`, `git log`/`fetch` and `npm ci` ran without asking.
  - **The working directory does not confine it:** it worked in other checkouts on the machine.
  - **What to rely on:** treat permission requests as a gate for edits and dangerous commands, not as a sandbox. Real confinement comes from the operating system: a separate user or a container.
  - **At the time limit:** the run stopped at 7 minutes. The reply now lists its last steps, and a permission request still waiting is withdrawn.
  - **Readability:** a request now reads as a heading, the command in a code block, and what each answer does.
- **Confinement is a container (decided after the first run):**
  - **The command:** the job runs `docker run --rm -i --init` with the Hermes image.
  - **What it mounts:** only the sandbox, at `/work` (`sessionCwd`), and a dedicated Hermes home holding just the model configuration. There is no Timeline MCP, token or host credential.
  - **What it drops:** every capability except `SETUID` and `SETGID`, which the image needs to drop from root to its own user. It also sets `no-new-privileges` and limits memory and processes. The Hermes home is a Docker volume owned by that user.
  - **The only secret** it receives is the provider key.
  - **What this means:** the agent can read and change the sandbox and reach the network. It cannot touch other checkouts, push with the owner's git or `gh` credentials, or use the owner's keys. A pull request becomes a change in the sandbox that a person reviews and pushes.
