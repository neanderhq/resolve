CREATE TABLE ticket_followups (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  revision uuid NOT NULL,
  due_at timestamptz,
  utc_offset_minutes smallint NOT NULL CHECK (utc_offset_minutes BETWEEN -840 AND 840),
  remind_day_before boolean NOT NULL CHECK (NOT remind_day_before OR due_at IS NOT NULL),
  PRIMARY KEY (tenant_id,ticket_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id)
);
