-- Generated from migrations/014_composer_logout.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='014_composer_logout.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='014_composer_logout.sql' AND checksum='a69b0781c3faa86d941cf5f493cdd31c965eda8a34f0d649d7fe978c172d0bca') THEN RAISE EXCEPTION 'Applied migration changed: 014_composer_logout.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$CREATE TABLE composer_logouts (
  browser_hash text NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  generation uuid NOT NULL,
  PRIMARY KEY (browser_hash, actor_id)
);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('014_composer_logout.sql','a69b0781c3faa86d941cf5f493cdd31c965eda8a34f0d649d7fe978c172d0bca');
 END IF;
END $resolve_bridge$;
