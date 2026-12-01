# Resolve architecture

Next.js App Router, React and TypeScript retain standalone Linux production output.
Runtime and original package versions remain pinned in mise.toml and the lockfile.
The app uses pg for PostgreSQL, PDF.js for PDFs and native canvas/Sharp for bounded
file validation. Drizzle is a development-only migration adapter dependency, not
an application ORM. There is no external
font, image, analytics, client-side secret or browser database dependency.

`lib/db.ts` owns a bounded Postgres pool and transactions. `lib/auth.ts` owns
authentication, server-checked sessions, first-admin setup and recovery.
`lib/resolve.ts` owns scoped reads/writes. SQL migrations define composite
business-scoped foreign keys. Authorization is enforced by server functions, not
React components or database RLS. Never give database credentials to browsers.

Server-rendered pages obtain session cookies and request only authorized records.
The client form component sends bounded URL-encoded forms to the single mutation
route; the server checks the exact configured Origin, session, role and business
before writing. Customer SQL excludes private notes rather than hiding them in UI.
The business ID is derived from the session and requester organization from the
database. Groups are staff security boundaries: managers/agents need membership
or an administrator's explicit record grant; customers need ownership or explicit
person/organization-ticket grants. Organization membership alone grants nothing.
Core mutations serialize against scoped reads/writes with business advisory locks
so committed grant/membership revocation is respected on the next operation.
See `docs/permissions.md` for the conservative role and migration policy.

Postgres/Neon use the server-only DATABASE_URL. Explicit migration/bootstrap tools
also ship in the production image. They are never executed automatically. Live
mail recovery uses Resend only if configured; tests substitute the transport,
not the recovery logic or database. Ticket mail, protected byte-preserving attachments, knowledge and reporting are
implemented. Mail/automation are explicit one-shot commands needing an owner-run
scheduler for reliable recurring work. Backup/restore verification runs only
against disposable local PostgreSQL; no managed backup service is provisioned.
