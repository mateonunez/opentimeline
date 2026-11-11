-- The twice-a-day digest was removed (ADR 0074): notifications are delivered as they arrive. Its delivery choice and
-- time zone have no reader, and the preferences input no longer admits them, so a client that echoes them back fails.
UPDATE memberships SET preferences = preferences - ARRAY['notificationDelivery','timeZone']
WHERE preferences ?| ARRAY['notificationDelivery','timeZone'];
