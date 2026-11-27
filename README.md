# Resolve

A private, responsive support workspace. Phase one adds real accounts, a customer
portal, staff ticket queues, public replies, private notes and resolve/reopen,
backed by Postgres/Neon. The next focused slice adds lifecycle states, saved drafts,
versioned replies and a transactional email queue. The production image includes
a one-off Resend worker, authenticated inbound processing and protected
files, verified with synthetic mail and isolated Postgres, not live inboxes. See
[live access requirements](docs/live-verification-access.md) before staging work.
See [phase-one handover](docs/phase-one-handover.md) for role rules, acceptance
statuses, synthetic-role setup and live-service blockers.

The current security patch adds manager accounts, group-scoped staff access and
explicit per-ticket person/organization grants. Organization membership or email
domains alone never grant ticket access. See [permissions](docs/permissions.md)
for the conservative role matrix, ungrouped triage and non-destructive migration
002 policy; [full acceptance](docs/acceptance-checklist.md) preserves every supplied
requirement and exclusion, current local verification and remaining live/preview
gates. Earlier GitHub passes certify only their recorded revision, not later work.

## Development

Use Node **24.22.3** and pnpm **11.18.0** (`mise.toml`).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open http://127.0.0.1:3000. Neander owns managed preview startup; do not start a
second preview server. The public sign-in page and health route render without
credentials, but usable accounts/tickets require the server configuration below.

## Database and first administrator

Copy `.env.example` to ignored `.env.local`, set a server-only `DATABASE_URL`
(Neon/Postgres), and set `APP_ORIGIN` to the exact browser origin with no trailing
slash. Use HTTPS except localhost. Never disable certificate verification for a
remote database; use the provider's `sslmode=verify-full` connection URL.
Neander runtime variables are declared in `.neander/compose.yaml`; enter actual
values only through its approved secret environment, never in source or logs.

Back up existing records, review the explicit migration, then run:

```sh
pnpm db:migrate
```

Migrations are transactional, advisory-locked and checksum-tracked. They do not
drop or replace accounts. Startup does not migrate or seed automatically. Use a
DDL-capable direct connection for migrations; give the web app a restricted
runtime role. Do not run fixtures against customer databases.

Only on an empty business database, set the first administrator's details:

```sh
export BOOTSTRAP_WORKSPACE='your-business'
export BOOTSTRAP_BUSINESS='Your Business'
export BOOTSTRAP_NAME='Your Name'
export BOOTSTRAP_EMAIL='you@your-business.example'
read -rs 'RESOLVE_FIRST_PASSWORD?First administrator password (12+ characters): '
printf '\n'
printf '%s' "$RESOLVE_FIRST_PASSWORD" | pnpm db:bootstrap
unset RESOLVE_FIRST_PASSWORD
```

The `read` command is for the pinned local zsh environment; it hides input and
does not put the password in shell history. On another shell, use its equivalent
hidden prompt and pipe the value on standard input. There are no default login
credentials, public signup or web bootstrap route. Bootstrap refuses any database
that already has a business. Existing users must sign in or use recovery, never
rerun setup to overwrite accounts. Admins can add staff/customers in People & teams
using securely shared initial passwords or recovery after mail is configured.

### Recovery email

Set server-only `RESEND_API_KEY` and a verified `EMAIL_FROM` in addition to
`APP_ORIGIN`. Creating an account does not send mail. Without a provider,
password recovery returns an honest unavailable error, not a fake success.
Provider acceptance is not proof of inbox delivery; real delivery is unverified
until the maintainer supplies approved access. Owner approval is required before
creating a provider account, purchasing services or verifying a sender domain.

### Ticket mail worker and protected files

In the approved production image, working directory `/app`, run exactly:

```sh
node scripts/dispatch-mail.mjs --confirm-dispatch
```

Use an owner-approved Neander one-off container job with the same reviewed image
digest, not a public HTTP endpoint or a second web server. Configure only that
job's `DATABASE_URL` (dedicated restricted mail role), `APP_ORIGIN`,
`RESEND_API_KEY`, `EMAIL_FROM` and `RESEND_RECEIVING_DOMAIN` in Neander secret
settings. The image entrypoint loads those settings. No live job or scheduler
has been provisioned. The scheduler owner must approve the mechanism, identity,
costs and a once-per-minute schedule; see the exact permissions, timeouts,
monitoring and recovery contract in [live access](docs/live-verification-access.md).

One invocation processes up to 20 eligible jobs, then exits. Each delivery has a
30-second committed lease, ten-second provider timeout, five-attempt limit and
23-hour safe retry window. Retries retain the original outbox ID and snapshotted
payload. Failed attempts exit nonzero; never reset IDs or retry budgets to force
an ambiguous delivery. Accepted/delayed/bounced mail is not automatically resent.

Email sends **authenticated links**, not file bytes or public/bearer URLs.
Public files present at the first attempt get per-file links; every new payload
also links to the signed-in conversation, including files uploaded later.
Downloading requires a current session and current ticket/file access. Private
notes/files never enter email or customer file lists. Previously snapshotted
payloads are not rewritten. Validated UTF-8 TXT, PDF, JPEG and PNG files are supported (256 KiB each;
five/message; 100/ticket). Apply additive migration `011_attachment_formats.sql`
explicitly with `pnpm db:migrate` before enabling the new formats; existing bytes
and relations are retained. PDF.js parses every page and Sharp fully decodes images
on the server; extensions, MIME declarations and contents must agree. Malformed,
truncated, encrypted/unreadable PDFs and unsupported formats are rejected. Parsing
uses at most two isolated workers per process, a five-second deadline and a 96 MiB
V8 old-generation limit per worker; images are limited to four million pixels and
PDFs to 100 pages. PNG CRCs and final chunks are checked; animated PNG is unsupported.
Original bytes are stored without conversion and always served as protected downloads.
No new runtime service or secret is needed; parser/native assets are packaged in the
standalone build. Local evidence and remaining publication gates are recorded in
[acceptance](docs/acceptance-checklist.md).

## SLA policies and local automation

Review and explicitly apply additive migrations `007_sla.sql` and
`008_automation.sql` with `pnpm db:migrate` before using this slice. Existing
accounts, tickets and messages are retained. Administrators open **People &
teams → SLA policies & local automation** to configure targets and calendars;
the ticket sidebar shows clocks, due times, permanent breaches and a support-tier
editor. No contractual targets are silently assigned: an administrator supplies
the first-human-response and resolution targets in **business minutes**.

Policies match ticket priority, support tier and group. Group-specific matches
win, then tier, then priority; equal matches use policy-ID order. Calendars use
IANA time zones, Sunday-first weekly windows and dated local holidays, including
daylight-saving transitions. Waiting for the customer pauses both clocks;
resolution/closure stops them. Reopening resumes accumulated time without
resetting the first human public reply or recorded breaches. Private notes,
staff-recorded intake descriptions and automatic receipts are not human replies.
Edits and reassignment apply the newly matching policy going forward, preserving
earlier calendar snapshots. Without a replacement match an existing clock keeps
its last policy. Existing known human replies are retained, but elapsed time and
historical breaches before the first policy applies are not invented. Deadline
forecasts are bounded to ten years and the ticket warns if a target exceeds that
forecast.

Automation is opt-in per policy. It routes previously unassigned tickets once
to enabled **agent** accounts in a configured group using a persistent round-robin
cursor, and can raise breached tickets to a configured priority once. Follow-up
and closure-review delays are **wall-clock minutes**, producing private staff
notices once per pending/resolved episode, not customer emails or automatic
closure. Concurrent/repeated runs use transactional action keys; policies and
ticket state are rechecked after routing/escalation. No scheduler is provisioned.

Run a bounded batch of up to 100 tickets against the explicitly configured local
database using `pnpm automation:run --confirm-automation`. In the approved image,
the equivalent command in `/app` is
`node scripts/run-automation.mjs --confirm-automation`. Local Compose automation
is kept in `.neander/compose.automation.yaml`, separate from the single-service
Publish recipe. Run it explicitly with:

```sh
docker compose -f .neander/compose.yaml -f .neander/compose.automation.yaml --profile tools run --rm automation
```

This remains a one-shot command, without a public dispatch endpoint or a scheduled
service. No new provider secrets are needed.

## Knowledge base and satisfaction

Apply additive migration `009_knowledge_satisfaction.sql` explicitly before using
this section. No new runtime service, dependency or secret is required; the
existing Postgres/Neander configuration and image package the migration.

Staff open **Knowledge base** in navigation, add a category and create an article
with an active staff owner. All staff can write drafts and submit review copies;
managers/administrators publish, archive and restore. Each save creates an
immutable revision. A stale editor or restore returns a conflict instead of
overwriting another edit. Restore copies the selected revision to a **new draft**,
including its visibility/category/owner; the historical version is unchanged.
Its owner must still be active staff. Publish the restored draft separately.
Article text and titles are rendered as escaped plain text, never HTML/Markdown.

The anonymous entry is `/help`; the business help URL is `/help/<workspace>`.
Only published articles enter search/direct help URLs: public is anonymous,
customer is signed-in customers/staff **of that business**, staff is same-business
staff only. A foreign or expired session has public-only access. Category lists
contain only categories with articles visible to the reader. Search is literal,
case-insensitive title/body matching with 25 results per page. Draft, review,
archived and historical text stays in the staff editor, never customer payloads.
Changing an article to draft/review/archive removes its public help version;
there is no separately published old copy while editing.

An eligible resolution is an active → resolved transition on a nonmerged ticket
whose requester is an active customer. It creates one invitation in the requester's
signed-in conversation, in the same transaction. Repeated resolve/close does not
create another. Reopen then resolve creates a new cycle and keeps earlier answers.
Pre-migration resolutions are not backfilled with invented invitations. Each
invitation accepts one integer rating **1–5** and an optional plain-text comment
up to **2,000 characters**. Matching normalized retries return the original result;
changed retries conflict. Only the current original requester may read/answer,
not shared customers or staff. Answers are separate from public messages/mail.
**Delivery is portal-only:** no invitation email or extra outbox item is generated;
live email delivery is not claimed. Reporting of satisfaction remains next scope.

## Checks

```sh
pnpm verify
pnpm test:phase
pnpm audit --prod --audit-level high
pnpm exec playwright install chromium
docker build -f .neander/Dockerfile -t resolve:phase1 .
NEANDER_TEMPLATE_IMAGE=resolve:phase1 python3 scripts/test_entrypoint.py
NEANDER_TEMPLATE_IMAGE=resolve:phase1 pnpm test:worker
NEANDER_TEMPLATE_IMAGE=resolve:phase1 pnpm test:production
```

CI runs `policy`, `app` and `production` on pull requests and main pushes. These
cover types, lint, health/security tests, repository policy, production build,
real isolated Postgres behavior, container entrypoint and actual Chromium account/
ticket flow. `test:phase` and `test:production` create and destroy their own Docker
Postgres test containers, with generated synthetic credentials. Neither touches
your configured database. Production tests run temporary test servers, not a
managed preview. See [coverage](docs/testing.md). No live mail is used in tests.

For focused attachment Chromium regression after building the current image, run
`NEANDER_TEMPLATE_IMAGE=resolve:phase1 pnpm test:production --attachments-only`.
The default production run also includes this journey.

For only the immediate New Ticket subject regression, run
`NEANDER_TEMPLATE_IMAGE=resolve:phase1 pnpm test:production --ticket-creation-only`
after building that image. This verifies the submitted subject, one create request
and exactly one persisted ticket in isolated Postgres. Omitting the flag retains
the full production suite and all its existing assertions.

`pnpm test:sla` runs only the SLA/automation integration cases in disposable
Postgres; `node --test tests/sla.test.mjs` runs calendar/clock unit cases. The
default `pnpm test:phase` also includes the SLA integration cases in their own
isolated schema. For focused Chromium journeys after building the current image,
use `NEANDER_TEMPLATE_IMAGE=resolve:phase1 pnpm test:production --sla-only` or
`--ticket-assignment-only` for creation plus saved-assignment checks. The default
production run includes the SLA browser journey as well as all prior journeys.

For section-2 iteration, use `node --test tests/knowledge.test.mjs`,
`node scripts/verify-phase.mjs --knowledge-only`, and, after a fresh image build,
`NEANDER_TEMPLATE_IMAGE=resolve:phase1 pnpm test:production --knowledge-only`.
The default phase and production commands include these cases alongside all
existing core, collaboration and SLA coverage; focused runs do not replace them.

Optional local role fixtures require a separate **empty localhost database named
`resolve_synthetic`**, its configured `DATABASE_URL`, and `RESOLVE_ISOLATED_TEST=1`.
After explicit migrations, `pnpm db:fixtures` saves generated passwords only to
ignored mode-0600 `test-results/synthetic-roles.json`; never upload that file.

## Deployment and contributions

`.neander/compose.yaml` and `.neander/Dockerfile` define normal Neander Publish.
Work in feature branches and submit PRs; `main` requires passing CI and maintainer
review. Neander's current Publish flow can push to `main`, so verify it works from
an approved main revision without bypassing branch protection.

This repository remains private. Public release is a maintainer action after
acceptance; see [release procedure](docs/acceptance.md).

## Layout

- `app/`: Resolve screens, server rendering and origin-checked mutation route.
- `lib/`: Postgres transactions, authentication, server authorization/ticket flow.
- `migrations/`: reviewed schema changes, applied explicitly.
- `.github/`: CI, CODEOWNERS and PR checklist.
- `.neander/`: deployment recipe, Dockerfile and entrypoint.
- `scripts/`, `tests/`: verification and repository setup tools.
- `docs/`: handover, acceptance, the single bug CSV, verification and provenance.

Third-party packages retain their licenses. No open-source license is supplied
for this private repository; review licensing before public release. Source
provenance is recorded in [starter-provenance.json](docs/starter-provenance.json).

The imported repository is `neanderhq/resolve`. Repository operator/provenance
tools remain for policy compatibility; do not recreate or publish this repository
as part of setup. Feature work stays off main and requires normal review.
