ALTER TABLE mail_received ALTER COLUMN tenant_id DROP NOT NULL;

ALTER TABLE mail_received ADD CONSTRAINT mail_received_inbox_rejections_only
  CHECK (tenant_id IS NOT NULL OR (provider_id LIKE 'ses:%' AND outcome = 'rejected-address'));
