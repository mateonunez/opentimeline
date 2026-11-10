-- Semantic search (ADR 0055) compares the query with every stored vector. The same exact dot product as a PL/pgSQL
-- loop: about 1.75x faster than unnesting both arrays at 60k vectors, with identical results (ragged, empty and NULL
-- inputs keep the unnest semantics). pgvector remains the upgrade when the corpus outgrows an exact scan.
CREATE OR REPLACE FUNCTION embedding_similarity(a real[], b real[]) RETURNS double precision
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
  total double precision := 0;
  n integer := least(array_length(a, 1), array_length(b, 1));
BEGIN
  IF n IS NULL THEN
    RETURN NULL;
  END IF;
  IF array_position(a, NULL) IS NOT NULL OR array_position(b, NULL) IS NOT NULL THEN
    RETURN (SELECT sum(x::double precision * y) FROM unnest(a, b) AS t(x, y));
  END IF;
  FOR i IN 1..n LOOP
    total := total + a[i]::double precision * b[i];
  END LOOP;
  RETURN total;
END $$;
