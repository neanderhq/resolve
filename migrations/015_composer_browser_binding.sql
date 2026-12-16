ALTER TABLE sessions ADD COLUMN composer_browser_token text;
ALTER TABLE composer_logouts DROP COLUMN generation;
ALTER TABLE composer_logouts ADD COLUMN generation integer NOT NULL DEFAULT 1;
ALTER TABLE composer_logouts ALTER COLUMN generation SET DEFAULT 0;
