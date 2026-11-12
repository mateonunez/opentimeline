# ADR 0079 — Private spaces stay in their own context

Accepted, 12 November 2026.

Space membership grants access; it does not opt a member into mixing private work into global timelines. Until a dedicated explicit setting exists, private-space contributions stay out of global discovery for every member, including their authors and responsible people.

Global For you, Latest, followed-author and saved lists, search/Files/profiles, related discovery, catch-up, refs, profile topics and notification/attention lists exclude private-space contributions. Space lists and the sidebar still let an authorized member open their spaces. An explicit `space` filter, an exact conversation search, direct contribution/conversation/export/asset reads and assigned Ask execution retain the existing membership checks. Inside-space related links carry that space's scope.

The implementation separates the shared `inTimeline` discovery rule from `visible` access checks. Eligibility is checked before selecting and paginating results, and again when resuming a frozen For you session. A scoped For you session records its space in its existing diagnostic metadata; continuation must retain that scope, and update checks remain in it. Older global sessions keep their order but lose newly ineligible private entries. Client snapshots and optimistic publications also pass the scope rule before rendering.

No membership, credential, contribution, bookmark, subscription, notification read state or checkpoint is deleted to implement this choice. Existing checkpoints beyond current global activity read as caught up. The rule changes the default placement of authorized content, not the access boundary. No setting, preference, migration or execution grant is introduced here. A future opt-in setting must change the discovery rule consistently across HTTP, MCP and restored browser state.
