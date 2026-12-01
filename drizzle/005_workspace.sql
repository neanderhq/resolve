-- Generated from migrations/005_workspace.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='005_workspace.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='005_workspace.sql' AND checksum='a69b3118f0dfd62b87cb9b60b9851e2bbe269ad598c7162cc77892f9f5049990') THEN RAISE EXCEPTION 'Applied migration changed: 005_workspace.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE tickets ADD COLUMN category text NOT NULL DEFAULT '' CHECK (length(category)<=80);
ALTER TABLE tickets ADD COLUMN product text NOT NULL DEFAULT '' CHECK (length(product)<=80);
ALTER TABLE tickets ADD COLUMN tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags)<=20);
ALTER TABLE tickets ADD COLUMN channel text NOT NULL DEFAULT 'portal' CHECK (channel IN ('portal','phone','walk_up','email'));
CREATE INDEX tickets_workspace_page ON tickets(tenant_id,updated_at DESC,id DESC);
CREATE INDEX tickets_tags ON tickets USING gin(tags);

CREATE TABLE saved_views (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  filters jsonb NOT NULL CHECK (jsonb_typeof(filters)='object'),
  UNIQUE (tenant_id,user_id,name),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
CREATE TABLE ticket_events (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  kind text NOT NULL,
  before_data jsonb NOT NULL,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,actor_id) REFERENCES users(tenant_id,id)
);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('005_workspace.sql','a69b3118f0dfd62b87cb9b60b9851e2bbe269ad598c7162cc77892f9f5049990');
 END IF;
END $resolve_bridge$;
