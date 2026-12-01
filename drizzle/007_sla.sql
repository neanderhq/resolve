-- Generated from migrations/007_sla.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='007_sla.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='007_sla.sql' AND checksum='4ccc070f396702423155046ff2716bf63b49d8edda4e99dfdbf9d19259708624') THEN RAISE EXCEPTION 'Applied migration changed: 007_sla.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$ALTER TABLE tickets ADD COLUMN support_tier text NOT NULL DEFAULT '' CHECK (length(support_tier)<=80);
ALTER TABLE messages ADD COLUMN human_response boolean NOT NULL DEFAULT false;
ALTER TABLE messages ADD CHECK (NOT human_response OR NOT private);

CREATE TABLE sla_policies (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  priority text NOT NULL CHECK (priority IN ('*','low','normal','high','urgent')),
  tier text NOT NULL DEFAULT '' CHECK (length(tier)<=80),
  group_id uuid,
  response_minutes integer NOT NULL CHECK (response_minutes BETWEEN 1 AND 525600),
  resolution_minutes integer NOT NULL CHECK (resolution_minutes BETWEEN 1 AND 525600),
  timezone text NOT NULL,
  weekly jsonb NOT NULL,
  holidays jsonb NOT NULL DEFAULT '[]',
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,group_id) REFERENCES groups(tenant_id,id)
);
CREATE TABLE sla_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  snapshot jsonb NOT NULL,
  human_response boolean NOT NULL DEFAULT false,
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id)
);
CREATE INDEX sla_events_ticket ON sla_events(tenant_id,ticket_id,id);
CREATE TABLE ticket_sla (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  calculated_at timestamptz NOT NULL,
  state jsonb NOT NULL,
  PRIMARY KEY (tenant_id,ticket_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id)
);
CREATE TABLE sla_breaches (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  metric text NOT NULL CHECK (metric IN ('response','resolution')),
  breached_at timestamptz NOT NULL,
  policy_id uuid NOT NULL,
  PRIMARY KEY (tenant_id,ticket_id,metric),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,policy_id) REFERENCES sla_policies(tenant_id,id)
);

CREATE FUNCTION sla_snapshot(ticket tickets) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('status',ticket.status,'merged',ticket.merged_into IS NOT NULL,'policy',
    (SELECT to_jsonb(policy) FROM sla_policies policy WHERE policy.tenant_id=ticket.tenant_id AND policy.enabled
      AND policy.priority IN ('*',ticket.priority) AND policy.tier IN ('',ticket.support_tier)
      AND (policy.group_id IS NULL OR policy.group_id=ticket.group_id)
      ORDER BY ((policy.group_id IS NOT NULL)::int*4+(policy.tier<>'')::int*2+(policy.priority<>'*')::int) DESC,policy.id LIMIT 1))
$$;
CREATE FUNCTION capture_ticket_sla() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO sla_events(tenant_id,ticket_id,snapshot) VALUES(NEW.tenant_id,NEW.id,sla_snapshot(NEW));
  RETURN NEW;
END $$;
CREATE TRIGGER sla_ticket_created AFTER INSERT ON tickets FOR EACH ROW EXECUTE FUNCTION capture_ticket_sla();
CREATE TRIGGER sla_ticket_changed AFTER UPDATE ON tickets FOR EACH ROW
  WHEN ((OLD.status,OLD.priority,OLD.group_id,OLD.support_tier,OLD.merged_into) IS DISTINCT FROM
        (NEW.status,NEW.priority,NEW.group_id,NEW.support_tier,NEW.merged_into)) EXECUTE FUNCTION capture_ticket_sla();
CREATE FUNCTION capture_human_response_sla() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ticket tickets;
BEGIN
  IF NEW.human_response AND NOT NEW.private AND EXISTS(SELECT 1 FROM users WHERE tenant_id=NEW.tenant_id AND id=NEW.author_id AND role IN ('admin','manager','agent') AND active) THEN
    SELECT * INTO ticket FROM tickets WHERE tenant_id=NEW.tenant_id AND id=NEW.ticket_id FOR UPDATE;
    INSERT INTO sla_events(tenant_id,ticket_id,snapshot,human_response) VALUES(NEW.tenant_id,NEW.ticket_id,sla_snapshot(ticket),true);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sla_human_response AFTER INSERT ON messages FOR EACH ROW EXECUTE FUNCTION capture_human_response_sla();

INSERT INTO sla_events(tenant_id,ticket_id,snapshot)
SELECT tenant_id,id,sla_snapshot(tickets) || jsonb_build_object('prior_response_at',
  (SELECT min(message.created_at) FROM messages message JOIN users author ON author.tenant_id=message.tenant_id AND author.id=message.author_id
    WHERE message.tenant_id=tickets.tenant_id AND message.ticket_id=tickets.id AND NOT message.private AND author.role IN ('admin','manager','agent')
      AND message.id<>(SELECT opening.id FROM messages opening WHERE opening.tenant_id=tickets.tenant_id AND opening.ticket_id=tickets.id ORDER BY opening.created_at,opening.id LIMIT 1)))
FROM tickets;
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('007_sla.sql','4ccc070f396702423155046ff2716bf63b49d8edda4e99dfdbf9d19259708624');
 END IF;
END $resolve_bridge$;
