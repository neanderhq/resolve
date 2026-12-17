CREATE TABLE service_check_settings (
  tenant_id uuid PRIMARY KEY REFERENCES businesses(id),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  specialist_group_id uuid,
  revision uuid NOT NULL,
  FOREIGN KEY (tenant_id,specialist_group_id) REFERENCES groups(tenant_id,id)
);

CREATE TABLE ticket_service_checks (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('passed','failed')),
  handed_off boolean NOT NULL,
  PRIMARY KEY (tenant_id,ticket_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id)
);
