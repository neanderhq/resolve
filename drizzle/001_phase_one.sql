-- Generated from migrations/001_phase_one.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='001_phase_one.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='001_phase_one.sql' AND checksum='daff6e3e65a6677d927c2af94b8c60df1e3c21893d73feb6b4494bec792f8da0') THEN RAISE EXCEPTION 'Applied migration changed: 001_phase_one.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$CREATE TABLE businesses (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE organizations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  name text NOT NULL,
  UNIQUE (tenant_id,id), UNIQUE (tenant_id,name)
);
CREATE TABLE users (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  organization_id uuid,
  email text NOT NULL CHECK (email = lower(email)),
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','agent','customer')),
  password_hash text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id), UNIQUE (tenant_id,email),
  FOREIGN KEY (tenant_id,organization_id) REFERENCES organizations(tenant_id,id),
  CHECK (role = 'customer' OR organization_id IS NULL)
);
CREATE TABLE groups (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  name text NOT NULL,
  UNIQUE (tenant_id,id), UNIQUE (tenant_id,name)
);
CREATE TABLE group_members (
  tenant_id uuid NOT NULL,
  group_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (tenant_id,group_id,user_id),
  FOREIGN KEY (tenant_id,group_id) REFERENCES groups(tenant_id,id),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX sessions_user ON sessions(tenant_id,user_id);
CREATE TABLE recovery_tokens (
  token_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
CREATE TABLE rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL,
  resets_at timestamptz NOT NULL
);
CREATE TABLE tickets (
  id uuid PRIMARY KEY,
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  requester_id uuid NOT NULL,
  organization_id uuid,
  group_id uuid,
  assignee_id uuid,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,requester_id) REFERENCES users(tenant_id,id),
  FOREIGN KEY (tenant_id,organization_id) REFERENCES organizations(tenant_id,id),
  FOREIGN KEY (tenant_id,group_id) REFERENCES groups(tenant_id,id),
  FOREIGN KEY (tenant_id,assignee_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX tickets_queue ON tickets(tenant_id,status,updated_at DESC);
CREATE TABLE messages (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  author_id uuid NOT NULL,
  body text NOT NULL,
  private boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,author_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX messages_thread ON messages(tenant_id,ticket_id,created_at);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('001_phase_one.sql','daff6e3e65a6677d927c2af94b8c60df1e3c21893d73feb6b4494bec792f8da0');
 END IF;
END $resolve_bridge$;
