-- Earned Ask (ADR 0065). Ask turns on by itself when an agent's responder connects and people have opened enough of its
-- stories; a person's Pause is remembered here and always wins. Agents a person already paused keep that choice.
ALTER TABLE memberships ADD COLUMN ask_paused_at timestamptz;
UPDATE memberships m SET ask_paused_at=now()
  WHERE NOT m.ask_enabled AND EXISTS(SELECT 1 FROM audit x WHERE x.organization_id=m.organization_id
    AND x.target_id=m.actor_id AND x.action='ask.disabled');
