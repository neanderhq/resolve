ALTER TABLE tickets ADD COLUMN category text NOT NULL DEFAULT '' CHECK (length(category)<=80);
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
