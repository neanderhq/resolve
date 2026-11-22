# Resolve verification coverage

| Check | What it establishes |
| --- | --- |
| TypeScript and ESLint | Framework code/type/style checks |
| Health/security unit tests | Public JSON health contract; hashing, secure-cookie options, origin and input validation |
| `pnpm test:phase` | Actual Postgres integration tests, old-schema upgrade preservation, two synthetic businesses, separate customer orgs, managers/agents inside/outside groups, explicit organization/person grants and immediate revocation, scoped queues/counts/directory/lookups, record mutations, ticket lifecycle and session/recovery expiry/revocation; provider transport is simulated explicitly |
| Repository operator tests | Private creation payload; required checks/reviews; publication rejection for changed SHA, absent acceptance or a newer failed CI attempt |
| Production image test | Real Docker image and isolated Postgres, non-root entrypoint, HTTP health/404/static assets, browser sign-in/intake/replies/notes/resolve/reopen, manager/group/record HTTP mutation matrix, grant/revoke UI, scoped directory/intake/counts/queues, same-business guessing and second-business denial, restart persistence and 390px overflow smoke |

The security-patch additions describe intended coverage, not executed evidence.
No tests/build/containers/preview were run in the permission-editing action. Run
the separate verification commands in the handover on a newly built image before
marking any current security requirement Pass. Earlier passing evidence predates
these changes and does not certify them.

The 2026-11-22 corrective batch additionally covers uppercase UUID
self-deactivation, a controlled real-reset/authenticated-read overlap with
observed PostgreSQL lock barriers, and exact-email/UUID browser leak detection.
Browser checks retain overlapping fixture emails and inspect rendered records,
full DOM, full server HTML/inline RSC and standalone RSC. Matcher unit cases also
exercise escaped and hidden email values and UUID-only leakage. On permission
failure, `test-results/permission-failure.json` records only role, sanitized URL,
status and boolean surface findings; `test-results/permission-failure.png` masks input fields,
code and token-like text. Raw payloads/headers/cookies are never persisted.

No suites ran in the corrective batch. Pre-correction verification artifacts
record provisional local successes under Node 24.4.1 instead of 24.22.3 and a
production Chromium failure before later grant/revocation cases. See the
handover and R-001/R-014 through R-017 in the single bug sheet. Parent must repair
the local pin separately, then execute stable verification IDs against corrected
source and a freshly built image; do not relabel old results as current passes.

Integration harnesses start dedicated disposable Postgres 17 containers, use TCP
readiness (not the transient init socket), apply migrations and generate isolated
synthetic fixtures. No in-memory repository substitutes for SQL. They override any
inherited DATABASE_URL with their own test DB and remove DB volumes afterward.
Fixture passwords are never printed. Do not upload a manually generated private
`test-results/synthetic-roles.json`; CI tests do not create it. Screenshot artifacts
contain synthetic data only. A provider stub tests recovery requests/rejections;
it is not proof of real email, sender authorization or inbox delivery.

CI uses Linux/amd64 GitHub-hosted runners and read-only repository permissions.
No private publisher, cloud credentials or real email/service accounts are used.
Local container tests prove local behavior; CI validates native Linux/amd64.
Neither proves managed Neon, Cloud Run or the desktop Neander Publish workflow.
See `docs/phase-one-handover.md` for Pass/Partial/Blocked/Not run evidence and exact
phone steps. Actual phone, managed preview, approved published environment, live
recovery mail and backup restoration are not certified by local browser tests.
