ALTER TABLE ticket_sla ADD COLUMN replay_pending boolean NOT NULL DEFAULT false;
CREATE INDEX ticket_sla_pending ON ticket_sla(tenant_id,ticket_id) WHERE replay_pending;
