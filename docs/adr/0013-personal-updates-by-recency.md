# ADR 0013 — Personal updates follow recency, not permanent Ask pins

Accepted locally, 1 November 2026, after the owner reported a new liked/saved story missing from For you.

The read-only diagnosis found the story already included: the reader's last five v3 selections contained it, initially seventh and later fifth. Its like and save existed. Four older unread Ask answers always occupied the first four positions, ahead of the newer subscribed story. This was the specified type hierarchy, not a missing publication, ignored signal or stale cutoff. It made the opening of the feed appear unchanged and buried new personal activity.

Policy `attention-v4` groups direct questions, Ask answers and subscribed updates in one personal lane. The newest exact reason sequence wins inside that lane. Personal relationships still precede followed-author/discovery scoring; topic affinity, freshness, diversity, tenant/mute checks and conversation grouping remain unchanged. A new Ask/question still leads older personal activity, but an old answer no longer permanently pins itself above a newer update in a followed conversation.

The regression reproduces four unread answered Asks followed by a liked/saved, subscribed story with a new contribution. It fails on v3 and passes on v4 while retaining all four answers and exact read/subscription state. No read, ACK or notification state is synthesized to make the feed move. Refresh does not promise random/new content when there is no new eligible evidence.

Frozen v3 sessions now report expired through the status endpoint, matching the existing page-read rejection on policy mismatch. The UI offers Refresh; cards do not silently reorder mid-read. No migration, model or additional tracking is introduced. Earlier ADRs' strict Ask-before-subscription ordering is superseded by this decision.
