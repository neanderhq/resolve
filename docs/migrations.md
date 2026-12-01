# Migration adapter

Resolve keeps its raw migrations and checksum journal. Publish’s supported Node profile reads a generated Drizzle SQL adapter per raw migration. Each adapter checks the original checksum, skips an already applied file and records a new migration under the same advisory lock as scripts/migrate.mjs.

Add a new SQL file in migrations/, then run **pnpm db:publish:generate** and commit the new generated adapter and journal. Existing entries remain unchanged. Never edit applied raw SQL or generated adapters; the generator rejects changed existing inputs. The build runs pnpm db:publish:check and fails if the generated set is stale.

This is a migration-only dependency; the application continues using pg and raw SQL. Either migration command can initialize PostgreSQL, adopt the other’s migration journal and apply later additive migrations while preserving records.
