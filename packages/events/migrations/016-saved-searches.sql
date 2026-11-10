-- Personal bounded shortcuts, separate from replaceable notification preferences.
ALTER TABLE memberships ADD COLUMN saved_searches jsonb NOT NULL DEFAULT '[]'
 CHECK (jsonb_typeof(saved_searches)='array' AND jsonb_array_length(saved_searches)<=20);
