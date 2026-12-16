# Verification coverage

- pnpm verify: generated migration drift, TypeScript, ESLint, all existing Node unit/security tests, public repository policy and standalone build.
- pnpm test:phase: actual disposable PostgreSQL authorization, lifecycle, permissions, SLA, collaboration, knowledge, reporting and operations tests. Provider transports are explicitly simulated.
- pnpm test:worker: actual packaged PDF/image workers and malformed-file rejection in the built image.
- pnpm test:production: existing comprehensive built-image browser/role/grant/revocation, private-note, upload, navigation and restart suite with isolated fictional data.
- pnpm test:template: actual template seed, TLS cookies, all four roles, customer credentials rejected for every staff account, denied cross-origin/foreign records, original attachment bytes and edit/password preservation across reseed/restart; optional gallery capture uses fictional data only.
- node scripts/verify-recovery.mjs --confirm-isolated: independent database backup/restore with row fingerprints, original file bytes and preserved identity sequence.
- Public CI audits every committed lockfile and the actual image at all severities. A clean current scan is not a guarantee against future vulnerabilities.

These checks do not establish live email delivery, managed cloud deployment or physical-phone behavior.
