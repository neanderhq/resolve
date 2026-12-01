-- Generated from migrations/008_automation.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='008_automation.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='008_automation.sql' AND checksum='38f30313caf2158caecc4f7e5bb08c871323f56bdf4a92e6306162e859e72e7f') THEN RAISE EXCEPTION 'Applied migration changed: 008_automation.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE sla_policies ADD COLUMN route_group_id uuid;
ALTER TABLE sla_policies ADD FOREIGN KEY (tenant_id,route_group_id) REFERENCES groups(tenant_id,id);
ALTER TABLE sla_policies ADD COLUMN escalation_priority text CHECK (escalation_priority IN ('low','normal','high','urgent'));
ALTER TABLE sla_policies ADD COLUMN followup_minutes integer CHECK (followup_minutes BETWEEN 1 AND 525600);
ALTER TABLE sla_policies ADD COLUMN closure_reminder_minutes integer CHECK (closure_reminder_minutes BETWEEN 1 AND 525600);
CREATE TABLE automation_cursors (
  tenant_id uuid NOT NULL,
  group_id uuid NOT NULL,
  last_user_id uuid NOT NULL,
  PRIMARY KEY (tenant_id,group_id),
  FOREIGN KEY (tenant_id,group_id) REFERENCES groups(tenant_id,id),
  FOREIGN KEY (tenant_id,last_user_id) REFERENCES users(tenant_id,id)
);
CREATE TABLE automation_actions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  action_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('route','escalation','followup','closure-reminder')),
  detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id,ticket_id,action_key),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id)
);
CREATE INDEX automation_actions_ticket ON automation_actions(tenant_id,ticket_id,created_at);
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('008_automation.sql','38f30313caf2158caecc4f7e5bb08c871323f56bdf4a92e6306162e859e72e7f');
 END IF;
END $resolve_bridge$;
