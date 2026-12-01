-- Generated from migrations/009_knowledge_satisfaction.sql; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='009_knowledge_satisfaction.sql') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='009_knowledge_satisfaction.sql' AND checksum='58b0be0066f58f283ced15aee31f2ac213fa1ccbbafc21ade3788851f2daa607') THEN RAISE EXCEPTION 'Applied migration changed: 009_knowledge_satisfaction.sql'; END IF;
 ELSE
  EXECUTE $resolve_sql$CREATE TABLE help_categories (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  UNIQUE (tenant_id,id), UNIQUE (tenant_id,name)
);
CREATE TABLE help_articles (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES businesses(id),
  category_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  visibility text NOT NULL CHECK (visibility IN ('public','customer','staff')),
  status text NOT NULL CHECK (status IN ('draft','review','published','archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,category_id) REFERENCES help_categories(tenant_id,id),
  FOREIGN KEY (tenant_id,owner_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX help_articles_lookup ON help_articles(tenant_id,status,visibility,updated_at DESC,id);
CREATE TABLE help_revisions (
  tenant_id uuid NOT NULL,
  article_id uuid NOT NULL,
  version integer NOT NULL,
  category_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  visibility text NOT NULL,
  status text NOT NULL,
  actor_id uuid NOT NULL,
  restored_from integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,article_id,version),
  FOREIGN KEY (tenant_id,article_id) REFERENCES help_articles(tenant_id,id),
  FOREIGN KEY (tenant_id,category_id) REFERENCES help_categories(tenant_id,id),
  FOREIGN KEY (tenant_id,owner_id) REFERENCES users(tenant_id,id),
  FOREIGN KEY (tenant_id,actor_id) REFERENCES users(tenant_id,id)
);
CREATE FUNCTION preserve_help_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Help revisions are immutable';
END;
$$;
CREATE TRIGGER help_revision_immutable BEFORE UPDATE OR DELETE ON help_revisions
FOR EACH ROW EXECUTE FUNCTION preserve_help_revision();
CREATE TABLE satisfaction_invitations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  requester_id uuid NOT NULL,
  cycle integer NOT NULL CHECK (cycle > 0),
  resolved_at timestamptz NOT NULL DEFAULT now(),
  rating integer CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL DEFAULT '' CHECK (length(comment) <= 2000),
  answered_at timestamptz,
  UNIQUE (tenant_id,ticket_id,cycle),
  FOREIGN KEY (tenant_id,ticket_id) REFERENCES tickets(tenant_id,id),
  FOREIGN KEY (tenant_id,requester_id) REFERENCES users(tenant_id,id),
  CHECK ((rating IS NULL AND answered_at IS NULL AND comment='') OR (rating IS NOT NULL AND answered_at IS NOT NULL))
);
CREATE FUNCTION preserve_satisfaction_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Satisfaction history cannot be deleted'; END IF;
  IF (NEW.id,NEW.tenant_id,NEW.ticket_id,NEW.requester_id,NEW.cycle,NEW.resolved_at)
    IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.ticket_id,OLD.requester_id,OLD.cycle,OLD.resolved_at)
    OR OLD.answered_at IS NOT NULL THEN
    RAISE EXCEPTION 'Satisfaction history cannot be rewritten';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER satisfaction_history_immutable BEFORE UPDATE OR DELETE ON satisfaction_invitations
FOR EACH ROW EXECUTE FUNCTION preserve_satisfaction_history();
$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('009_knowledge_satisfaction.sql','58b0be0066f58f283ced15aee31f2ac213fa1ccbbafc21ade3788851f2daa607');
 END IF;
END $resolve_bridge$;
