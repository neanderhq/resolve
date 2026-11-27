-- Expand only the MIME allowlist; retain all bytes, size constraints and relations.
ALTER TABLE attachments DROP CONSTRAINT attachments_content_type_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_content_type_check
  CHECK (content_type IN ('text/plain','application/pdf','image/jpeg','image/png'));
