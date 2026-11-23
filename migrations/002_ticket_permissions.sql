ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','manager','agent','customer'));

CREATE TABLE ticket_user_grants (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  user_id uuid NOT NULL,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,ticket_id,user_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id),
  FOREIGN KEY (tenant_id,granted_by) REFERENCES users(tenant_id,id)
);
CREATE TABLE ticket_organization_grants (
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,ticket_id,organization_id),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,organization_id) REFERENCES organizations(tenant_id,id),
  FOREIGN KEY (tenant_id,granted_by) REFERENCES users(tenant_id,id)
);
