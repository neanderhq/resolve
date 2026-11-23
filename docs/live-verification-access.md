# Resolve staging and live-verification access

No service, account, domain, paid plan or expanded access was provisioned. No
actual connection string, credential, test password or inbox login belongs in
this document, source control, screenshots or logs. A paid Neander plan or custom
domain is not a requirement. Ask the owner before any service or cost decision.

## Current approval and access status — 2026-11-23

At source HEAD `ecf5620`, the user approves outgoing use of the existing project
`RESEND_API_KEY` and `EMAIL_FROM="Resolve <no-reply@apps.neander.ai>"`, and confirms
the sender is verified. This records authorization, not an applied or runtime-verified
configuration. Fresh coordinating-session inspection found no active deployment,
empty history, `modules:[]` with no verified configuration, no published HTTPS URL
and no editable secure-panel fields. `EMAIL_FROM` was not set; `APP_ORIGIN` remains
unchanged. Secret presence, approved database connectivity and outbound scheduling
remain unconfirmed. Maintainer approval and real inbox/test-account access are not
established; no publication, live send, reset or sign-in ran. See acceptance and
R-039/R-040 for the worker and configuration blockers. Inbound remains untouched.

## Database — owner/platform action

Provide the **exact two connection strings for the approved staging Neander
Postgres database**, its project/branch/database identifiers and approval to use
synthetic Cedar/Harbor businesses and Atlas/Beacon organizations. The actual
hostnames and role names have not been supplied; they cannot safely be invented.
Use Neander's secret environment UI, not chat or a committed environment file:

| Use | Exact configuration slot / URL shape | Required permissions |
| --- | --- | --- |
| Running staging application | `DATABASE_URL=postgresql://<runtime-role>:<secret>@<approved-runtime-host>:5432/<staging-database>?sslmode=verify-full` | CONNECT to this database and USAGE on the application schema; USAGE on the ticket-number identity sequence; SELECT on businesses; SELECT/INSERT/UPDATE on users/organizations/groups/tickets/sessions/recovery_tokens/rate_limits; SELECT/INSERT on messages and ticket_submissions; SELECT/INSERT/DELETE on group_members/ticket_cc/ticket_user_grants/ticket_organization_grants; SELECT/INSERT/UPDATE/DELETE on ticket_drafts; SELECT/INSERT/UPDATE on mail_outbox and mail_intake; SELECT/INSERT on mail_events/mail_received/attachments; SELECT on mail_reply_routes. No schema ownership, CREATE, DROP, TRUNCATE, role administration or access to other databases. Bootstrap uses a separately approved one-off owner role, never broader web-service credentials. |
| Explicit migration one-off | Set that one-off process's `DATABASE_URL=postgresql://<migration-owner>:<secret>@<approved-direct-host>:5432/<same-staging-database>?sslmode=verify-full` | Direct non-pooling connection; CONNECT/USAGE/CREATE on the approved schema; ownership/ALTER/REFERENCES of migrated tables; CREATE FUNCTION/TRIGGER and required indexes/constraints; SELECT/INSERT on resolve_migrations and ability to create it. Keep these credentials out of the running web service. |

The migration tool reads `DATABASE_URL`; a separate `MIGRATION_DATABASE_URL`
variable is **not implemented**. Supply the direct URL only to the approved
one-off migration environment. Back up and review migrations 001–004 before
`pnpm db:migrate`; do not bootstrap or fixture an existing staging database.
Migration 003 adds fields/tables and initializes legacy resolved timestamps from
existing update times. It preserves accounts, message bodies, grants and statuses.
Restore privileges, retention, backup identifiers and a separate disposable
restore destination require owner approval. No staging or real database was
mutated in this implementation; tests create isolated localhost containers only.

Also supply exact HTTPS staging origin as `APP_ORIGIN`, and approved non-production
admin/manager/agent/customer role access privately. Lifecycle configuration is
`TICKET_CLOSE_AFTER_HOURS=24` and `TICKET_REOPEN_HOURS=168` by default (whole hours,
0–87600). Close is a manual staff action after resolution; there is no scheduled
closure job. The reopen window is inclusive and measured from closure if present,
otherwise resolution. Expired requester replies create ungrouped, unshared
follow-ups; no grants, private notes or files are copied.

## Sender and real inboxes — owner/mail administrator action

- Name the approved provider/account and region, any free-tier limits and who
  owns its billing. No provider account will be created without authorization.
- Approved sender: `EMAIL_FROM="Resolve <no-reply@apps.neander.ai>"`.
  The user confirms sender verification; runtime configuration and provider status
  have not been independently verified. Apply through secure settings when editable
  and confirm the provider permits the actual test recipients; no new domain needed.
- Recovery and ticket mail use server-only `RESEND_API_KEY` with permission to
  send from the approved sender, not account administration, contacts management
  or billing. The inbound web process also needs receiving-message/attachment
  read access; the worker does not. If separate provider keys are available,
  supply them to each process's own `RESEND_API_KEY` setting, not a broader shared
  account-admin key. Another provider requires a reviewed adapter.
- The packaged worker calls only `https://api.resend.com/emails`, with server
  authorization and a stable outbox-ID idempotency header; redirects are refused.
  There is no configurable provider endpoint or production synthetic-transport
  switch. Synthetic tests mount a test-only Node fetch preload outside the image.
  Confirm the provider account's actual idempotency and receiving contracts before
  live acceptance. No live ticket mail has been tested here.
- Give the tester secure access to at least two distinct customer inboxes and
  staff inboxes, with approved sender/recipient addresses, ability to inspect raw
  headers and attachments, and permission to send/reply. Cover both synthetic
  businesses and separate organizations. Verify password recovery with a different
  password, expired/used links and session revocation in those real inboxes.
- Record provider message ID and acceptance separately from received inbox message
  headers/timestamps. `accepted` in the queue means only provider acceptance;
  `failed` means acceptance was not confirmed; `suppressed` means access was
  withdrawn. Offline adapters prove neither inbox receipt nor a live round trip.

## Inbound proposal for client review — not configured

- Receiving address: `resolve@<approved-receiving-domain>`; reply routing:
  `reply+<48-char opaque token>@<approved-receiving-domain>`, bound to the ticket,
  business and recipient with sender authorization. Domain ownership, supported
  receiving/DNS/MX/routing and exact address require owner confirmation.
  Verified outgoing `apps.neander.ai` does not authorize it as a receiving domain.
- Webhook: `POST https://<published-host>/api/mail/resend`; subscribe to
  `email.received`, `email.delivered`, `email.delivery_delayed`, `email.bounced`,
  `email.complained`. The implementation verifies raw-body signatures with
  `RESEND_WEBHOOK_SECRET`; live event schemas and provider routing remain unverified.
  After review only, agree `RESEND_RECEIVING_DOMAIN`, `RESEND_INBOUND_ADDRESS`,
  `RESEND_INBOUND_TENANT_ID` and webhook secret through secure settings.
- Permissions: Resend **Sending access** is sufficient for outgoing mail;
  receiving content/attachment retrieval requires **Full access**. The actual
  existing key scope is unverified. Expanded access requires client review; use
  separately scoped worker/web keys where supported. See official
  [API key permissions](https://resend.com/docs/api-reference/api-keys/create-api-key).
- Cost: official [Resend pricing](https://resend.com/pricing) reports receiving
  consumes transactional quota with no separate per-message receiving fee;
  3 inboxes included, additional inboxes $1/month on paid pay-as-you-go;
  Pro/Scale overage $0.90/1,000 emails and Free 3,000/month. Rates and availability
  depend on the owner's actual plan and may change. Confirm that plan, allowances,
  retention and any scheduler cost before authorizing spend; none is approved here.

The packaged ticket worker currently requires `RESEND_RECEIVING_DOMAIN`, throwing
`Provider and receiving configuration required.` when absent, although the outbox's
Reply-To is optional. Approved outbound-only ticket mail therefore remains blocked
without reviewed receiving setup or a separately approved code change. Do not set
a placeholder domain to bypass this guard. Password recovery has no inbound
requirement. No inbound configuration or worker change is made by this proposal.

## Inbound routing and callbacks — implementation and owner gates

`POST /api/mail/resend` verifies raw-body Svix-style signatures using
`RESEND_WEBHOOK_SECRET` with a five-minute timestamp tolerance and event-ID/body
replay protection. It fetches received content from the fixed authenticated
Resend receiving API; supplied webhook body content is not trusted as mail.
Opaque reply routes must belong to the configured business and to the active
authenticated customer sender (DMARC pass), with current requester or explicit
person-granted CC access. Email/domain possession alone never grants access.
Unknown, inactive, spoofed or unsafe-content senders enter admin-only triage:
no user is created and attachments are not imported there. Manual provider review
is required for triaged files; retention in the provider account must be agreed.

The implemented adapter contract is synthetic-tested, not verified against a
live account. The owner/mail administrator must confirm it against the current
provider contract and supply:

1. Exact receiving address and routing domain; whether an already-owned domain's
   MX records or approved forwarding to a provider address are needed, exact
   required DNS values from the provider, and who can approve those changes.
2. Exact HTTPS `APP_ORIGIN`, `RESEND_RECEIVING_DOMAIN`, `RESEND_INBOUND_ADDRESS`
   and `RESEND_INBOUND_TENANT_ID` for the approved business. Register
   `<APP_ORIGIN>/api/mail/resend` only with owner approval and verified settings.
   One inbound business is configured per deployment; arbitrary multi-business
   routing is not implemented. A public URL alone is not ingestion authorization.
3. `RESEND_WEBHOOK_SECRET` through Neander's secret settings, plus an approved
   key rotation and replay/retry policy. No secrets in chat, source or logs.
4. Event subscriptions and verified example schemas for inbound received,
   outbound delivered, bounced/complained/deferred and provider errors as actually
   supported. Confirm message/event IDs, sender/envelope sender, To/CC,
   Message-ID/In-Reply-To/References, routing identifier, plain-text body,
   authentication/spam verdicts, auto-response/loop markers, and attachment
   metadata/content-fetch authentication, limits and retention.
5. Provider retry schedule/timeouts and test-event support. Tests must cover bad
   signatures, stale timestamps, duplicate/replayed/out-of-order events, unknown
   or spoofed senders, revoked senders, opaque-route guessing, loops/auto-replies,
   bounces, delayed mail and cross-business threading. Unknown senders must enter
   isolated triage, not become verified users or gain old-ticket access.

## Worker and scheduler — owner/platform setup contract

The reviewed production image includes `scripts/dispatch-mail.mjs`, `lib/` and
its runtime dependencies. Approved-image one-off command, working directory `/app`:

```sh
node scripts/dispatch-mail.mjs --confirm-dispatch
```

No HTTP dispatch endpoint, infrastructure provisioning or scheduler is added.
The owner must name Neander's supported scheduled-container/one-off job mechanism
and approve its identity, costs and configuration. Existing compose environment
declarations already cover all required settings; no unsupported scheduling
extension or new runtime variable is added. Configure the separate job as follows:

- Pin the same approved image digest as the web deployment; run as image user
  `node`, not root; no ingress/public URL, no Docker socket or host mounts.
- Grant the scheduler identity only invocation of this specific approved job,
  not image/configuration changes or secret/database access. Grant the runtime
  job identity only its five settings: dedicated `DATABASE_URL`, `APP_ORIGIN`,
  send-only `RESEND_API_KEY`, `EMAIL_FROM`, `RESEND_RECEIVING_DOMAIN`. Keep settings
  in Neander's secret settings; do not copy migration, bootstrap, webhook or inbox
  credentials into the worker. Restrict database and provider network access.
- Use an initially approved once-per-minute schedule, one active invocation,
  five-minute execution deadline and no immediate platform retry (next scheduled
  invocation retries eligible rows). One invocation selects up to 20 jobs.
  Overlapping/duplicate jobs are safe but add load; monitor backlog and approve
  any capacity increase. No actual platform schedule is claimed until configured.
- A committed 30-second lease survives process death; provider timeout is ten
  seconds; retry the same payload and outbox ID after lease expiry. Five attempts
  maximum and a conservative 23-hour window from first attempt bound ambiguity.
  No automatic resend for accepted/delivered/delayed/bounced/complained/suppressed
  deliveries. Recipient access and unchanged email are checked before each send.
- Exit 0 means the batch ran (including empty, busy or suppressed work), **not**
  inbox receipt. Exit 1 means configuration/runtime/provider failure. Logs contain
  counts/states only. Monitor failed, bounced, complained and stale/expired queue
  rows using authorized operator access; an expired budget may be skipped by the
  runner, so a successful empty invocation is not evidence of a healthy backlog.
  Escalate to the owner; never clear payload, change delivery IDs or reset budgets
  to force a resend. Check provider evidence before approving any new submission.

Dedicated database role: CONNECT on this database, USAGE on the app schema,
no ownership, superuser, CREATE, DDL, role administration or inherited broad role.
Apply these explicit grants as the separately approved database owner (replace
the role/schema names with the approved ones; do not run against unapproved data):

```sql
GRANT SELECT ON mail_outbox,tickets,messages,ticket_cc,ticket_user_grants,mail_reply_routes,mail_events TO resolve_mail_worker;
GRANT SELECT(id,tenant_id,email,active,role) ON users TO resolve_mail_worker;
GRANT SELECT(id,tenant_id,ticket_id,message_id,filename) ON attachments TO resolve_mail_worker;
GRANT UPDATE ON mail_outbox TO resolve_mail_worker;
GRANT INSERT,UPDATE ON mail_reply_routes TO resolve_mail_worker;
```

No sessions, password hashes, recovery tokens, attachment bytes, fixture/migration
rights or message-edit privileges are needed. This is a trusted server worker
with read access across businesses in that database, not a tenant-scoped role.
Use a dedicated restricted database where stricter isolation is required.
The synthetic packaged-worker test exercises exactly these grants and verifies
denial of recovery/password/file-byte/DDL/message-update privileges.

## Protected incoming and outgoing files

Files are private Postgres bytea rows with immutable upload keys and checksums,
not public objects. Both intake and uploads accept only validated plain UTF-8
`.txt` files (1–262144 bytes; five per message; 100 per ticket). Archives, images,
PDFs, active markup, binary and unsafe files are rejected or triaged, not silently
accepted. General attachment formats, malware scanning/quarantine and external
storage remain separate approved work, not a claim of full file acceptance.

Outbound mail includes **authenticated protected links, not MIME attachments**.
At the first attempt only public files attached to that exact message are linked
via `<APP_ORIGIN>/api/files/<id>`. Every new payload also links to its conversation
so later uploads can be found after sign-in. A failed/crashed send retains exactly
the original links/text/sender/recipient/key; files uploaded after that snapshot
are not appended to its immutable payload. Legacy snapshotted payloads without
links are not rewritten; send a newly approved public reply if links are needed.
Private note/file names, IDs and contents are excluded from customer payloads
and email. Each file download rechecks current session, business, ticket access
and message privacy; a forwarded URL grants no access. The user may need to sign
in via the conversation link before following a per-file link. Revocation blocks
future downloads/sends; already delivered text or downloaded bytes cannot be
recalled. Link presence is not proof of inbox receipt or provider retention.

Authorized inbound files are stored on the correct public message/ticket; unknown
senders' files are not imported or shared. Invalid/foreign routes are rejected.
Back up file bytes with the database. Owner-approved retention, archive/restore,
byte-identical backup restoration and live attachment round trip remain untested.
Closure reminders, SLA automation and group-2 UI features are separate work.

## Managed preview and remaining acceptance

Parent chat owns the managed preview. Launch command: `pnpm dev`; working
directory: `/Users/alireza/neander-projects/resolve-neander-worktrees/solace-minted-quiver`;
expected local URL: `http://127.0.0.1:3000` (use the actual managed forwarded URL
and matching `APP_ORIGIN` provided by Neander). Do not launch a second shell
preview server. Without approved database setup the sign-in page renders, but
ticket journeys cannot be accepted. Ask the parent to run its managed-preview
desktop HTTP/rendered check, then arrange secure role access and exact phone steps
against the approved URL. Preview, published desktop, actual phone, live email,
provider callbacks, scheduler and protected storage remain separate gates.
