CREATE TABLE composer_logouts (
  browser_hash text NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  generation uuid NOT NULL,
  PRIMARY KEY (browser_hash, actor_id)
);
