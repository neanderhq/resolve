# Resolve staging and live-verification access

No service, account, domain, paid plan or expanded access was provisioned. No
actual connection string, credential, test password or inbox login belongs in
this document, source control, screenshots or logs. A paid Neander plan or custom
domain is not a requirement. Ask the owner before any service or cost decision.

## Database — owner/platform action

Provide the **exact two connection strings for the approved staging Neander
Postgres database**, its project/branch/database identifiers and approval to use
synthetic Cedar/Harbor businesses and Atlas/Beacon organizations. The actual
hostnames and role names have not been supplied; they cannot safely be invented.
Use Neander's secret environment UI, not chat or a committed environment file:

| Use | Exact configuration slot / URL shape | Required permissions |
| --- | --- | --- |
| Running staging application | `DATABASE_URL=postgresql://<runtime-role>:<secret>@<approved-runtime-host>:5432/<staging-database>?sslmode=verify-full` | CONNECT to this database and USAGE on the application schema; USAGE on the ticket-number identity sequence; SELECT on businesses; SELECT/INSERT/UPDATE on users/organizations/groups/tickets/sessions/recovery_tokens/rate_limits; SELECT/INSERT on messages and ticket_submissions; SELECT/INSERT/DELETE on group_members/ticket_cc/ticket_user_grants/ticket_organization_grants; SELECT/INSERT/UPDATE/DELETE on ticket_drafts; SELECT/INSERT/UPDATE on mail_outbox. No schema ownership, CREATE, DROP, TRUNCATE, role administration or access to other databases. Bootstrap uses a separately approved one-off owner role, never broader web-service credentials. |
| Explicit migration one-off | Set that one-off process's `DATABASE_URL=postgresql://<migration-owner>:<secret>@<approved-direct-host>:5432/<same-staging-database>?sslmode=verify-full` | Direct non-pooling connection; CONNECT/USAGE/CREATE on the approved schema; ownership/ALTER/REFERENCES of migrated tables; CREATE FUNCTION/TRIGGER and required indexes/constraints; SELECT/INSERT on resolve_migrations and ability to create it. Keep these credentials out of the running web service. |

The migration tool reads `DATABASE_URL`; a separate `MIGRATION_DATABASE_URL`
variable is **not implemented**. Supply the direct URL only to the approved
one-off migration environment. Back up and review migrations 001–003 before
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
- Supply the provider-verified sender address and approved display name:
  `EMAIL_FROM="Resolve <approved-sender@approved-provider-or-owner-domain>"`.
  A provider-owned supported address/domain is acceptable; do not require buying
  a custom domain. Confirm the provider's rules permit the actual test recipients.
- Existing recovery mail uses server-only `RESEND_API_KEY` with permission to
  send from the approved sender, not account administration, contacts management
  or billing. If using another provider, implement and review that adapter first;
  do not assume this key connects the new ticket outbox.
- New ticket outbox delivery currently has only an **internal injected
  `MailTransport` interface**, exercised offline. It is not wired to Resend or
  any external API, scheduler or public dispatch endpoint. No live ticket mail
  is sent. Select and verify the provider-specific API/authentication and stable
  idempotency-key semantics before adding its adapter. A timeout may follow
  provider acceptance; retries must reuse the outbox ID and must not duplicate
  delivery. The internal adapter must respect its abort signal; timeout is ten
  seconds and the application permits at most five attempts per item.
- Give the tester secure access to at least two distinct customer inboxes and
  staff inboxes, with approved sender/recipient addresses, ability to inspect raw
  headers and attachments, and permission to send/reply. Cover both synthetic
  businesses and separate organizations. Verify password recovery with a different
  password, expired/used links and session revocation in those real inboxes.
- Record provider message ID and acceptance separately from received inbox message
  headers/timestamps. `accepted` in the queue means only provider acceptance;
  `failed` means acceptance was not confirmed; `suppressed` means access was
  withdrawn. Offline adapters prove neither inbox receipt nor a live round trip.

## Inbound routing and callbacks — implementation and owner gates

**No inbound email callback endpoint or provider payload contract is implemented
in this slice.** Opaque reply-route generation, authorized sender matching,
unknown-sender triage, attachment intake and authenticated replay-protected
callback processing remain Not run / implementation pending. Existing portal
authentication never treats email possession or a domain match as verification.
Do not send inbound events to the existing form action endpoint.

Before implementation, obtain and review official documentation for the chosen
provider's exact contract rather than inventing signature headers or payloads.
The owner must supply:

1. Exact receiving address and routing domain; whether an already-owned domain's
   MX records or approved forwarding to a provider address are needed, exact
   required DNS values from the provider, and who can approve those changes.
2. Exact HTTPS staging origin and the separately agreed callback path. The final
   callback URL is **not yet assigned**; it must be registered only once the
   authenticated endpoint and payload schema exist. A public URL alone is not
   authorization to ingest mail.
3. Signing-secret material through Neander's secret UI, key identifier/rotation
   policy, signature algorithm, header names, raw-body canonicalization, timestamp
   tolerance and event-ID uniqueness/retry rules. No current inbound secret env
   var is advertised as supported.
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

## Scheduler and files — separate unprovisioned dependencies

Provide the approved Neander scheduling mechanism, service identity, invocation
authentication/secret delivery, frequency, bounded retry/lease rules and cost
approval. The outbox dispatcher is a server-only library with no automatic runner;
it must not be exposed as an unauthenticated web endpoint. Its provider-independent
dedupe/revocation tests do not certify scheduler restart or provider timeout
ambiguity across a crashed process. Closure reminders and SLA automation are
separate future work.

For attachments, supply an approved private object store/bucket, region,
server-only read/write/delete scope limited to its staging prefix, short-lived
authorized download mechanism, malware/quarantine process, size/type limits,
retention and backup/restore policy. No public buckets or attachment URLs. File
permissions, archive and byte-identical restoration must be verified separately;
this slice does not accept files.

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
