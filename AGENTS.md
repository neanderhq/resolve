# Development guidance

- Read README.md for runtime, local setup and verification commands.
- Preserve PostgreSQL, custom session/role controls and bounded PDF/image workers.
- Raw migrations in migrations/ are authoritative. Regenerate the Publish adapter with pnpm db:publish:generate after adding a migration; never edit generated SQL or an applied migration.
- Read installed Next.js documentation before framework changes.
- Run pnpm verify plus relevant PostgreSQL, built-image, attachment and recovery checks.
- Use feature branches and required CI/security checks; no CODEOWNERS, automatic review requests or human approval gates.
- Never commit credentials, live customer data, local reports or provider keys.
