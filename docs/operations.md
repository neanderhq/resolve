# Operating Resolve

## Managed ticket and recovery email

Resolve uses the Neander email binding and the existing managed schedule. Publish
requires a provisioned `NEANDER_EMAIL_API_URL` and published inbox address.
Resolve uses the runtime's default AWS credentials in `AWS_REGION`. A preview can
exercise outbound receipts if the email foundation is enabled. Incoming mail
requires a published inbox and an active SES receipt rule.

Apply additive migration `012_managed_email.sql` before starting the new application.
It preserves existing ticket conversations, files, delivery records, pending and
unconfirmed direct sends, and historical reply routes. Resolve leaves those sends
and their stored envelopes in the original outbox. Managed processing never
submits them. New managed replies can reuse the same ticket and recipient through
a separate inbox alias. Links addressed to a historical provider domain still
require that domain and route.

An administrator enables scheduled checks in **Settings → SLA policies**. Each invocation processes a bounded batch of outgoing mail
and one inbox page for that business. The poll saves its cursor transactionally
even when the page is empty. It starts again when the cursor reaches the end.
Resolve checks business, sender authentication, recipient and ticket access
before appending an inbound reply. A bare inbox address creates new requests
in the only business on a single-business install. On a multi-business install,
set the optional `RESOLVE_INBOUND_WORKSPACE` to the workspace ID (**Settings → Company → Help centre address**) for new inbox
requests. Ticket-specific reply aliases keep their original business routing.

### Email that becomes a ticket

Apply additive migration `018_open_email_intake.sql`. From then on:

- Any sender opens a ticket. A new sender becomes a customer contact without a
  sign-in. A message joins an existing ticket only when it uses that person's own
  reply address, the sender is confirmed and the person can still open the ticket.
  Everything else opens a ticket of its own, and staff see why.
- These wait in **Email triage** for an administrator: email from a staff address,
  from an inactive account, an unconfirmed email that names a customer who has a
  sign-in, and more than 20 new requests from one sender in an hour.
- Automatic replies, bounces, bulk email and the app's own addresses are ignored.
  The same receipt, the same Message-ID, or the same words from one sender within
  an hour when an email has no Message-ID, make one ticket.
- A confirmed sender gets "We got your request" with the ticket number and no
  request text, at most three times in 24 hours. Unconfirmed senders and
  addresses that belong to machines get none.
- **Mark as spam** takes a ticket out of lists, reports and automation and keeps
  later email from that address in the Spam tab. **Not spam** undoes both.
  Marking an unconfirmed email never affects confirmed email from the address.
- A new ticket is announced to its group's members, or to all staff when it has no
  group. Administrators hear of it when nobody works in the group. People also hear of tickets assigned to them and of customer
  answers. Everyone can switch each kind off in their profile. Access and the
  choice are checked again right before sending.

**Settings → SLA policies** shows whether checks really run: On, Starting,
Problem, Stopped or Off, with the time of the last finished check.

Ticket replies and password-reset requests use an immutable envelope and one
idempotency key per logical message. Resolve encrypts the retry envelope with the
generated runtime secret and clears it once a receipt is acknowledged, access is
withdrawn, or the local submission window closes. Preserve the generated
`RESOLVE_AUTOMATION_KEY` across runtime restarts. An unconfirmed attempt may be
replayed with the same key and exact envelope. Once Neander acknowledges a
receipt, Resolve only reads that key. When access changes Resolve can observe a
saved receipt. Neander may already have the original envelope and can still send
it. A key conflict requires staff review.

The queue distinguishes an unconfirmed request from a saved queued job,
provider acceptance, uncertainty, rejection and expiry. Provider acceptance
only confirms SES accepted a submission. After two minutes without confirmation,
Neander may make one more submission. Two accepted submissions can produce two
copies. Dashboard indicators carry no guarantee of inbox delivery. Recovery
links still expire after 30 minutes and remain single use. Recovery requests use
a generic acknowledgement for matching and nonmatching accounts.

Invitations go out the same way, from **Settings → People**. They are valid for
seven days and work once; a new one ends the earlier ones, and accepting signs the
person in. An administrator can also create a link and pass it on. The list shows
whether an invitation is waiting, sent, refused or over.

The company name and logo from **Settings → Company** stand in every email. The logo
is public under an address that changes with each picture; mail programs may block
pictures, so the name is always there as text. The sender name itself comes from the
email binding. A requester who has never set a password gets answers without links
into the app. When one sender opens more than three tickets by email in 24 hours,
administrators get one summary for the rest.

The published inbox supplies plain text and limited headers. The managed email
API has no inbound attachment bytes or attachment inventory, and no application
feed for delivered, delayed, bounced or complained events. Its receipts expire
from the inbox after 14 days. Some historical automatic-reply signals, including
an application loop header, are absent from the managed contract. Resolve checks
the signals that are supplied, including `Auto-Submitted` and `Precedence`.
The historical worker, webhook and file import remain covered by isolated tests.

### Protected files

Email sends **authenticated links**, not file bytes or public/bearer URLs.
Public files present at the first attempt get per-file links; every new payload
also links to the signed-in conversation, including files uploaded later.
Downloading requires a current session and current ticket/file access. Private
notes/files never enter email or customer file lists. Previously snapshotted
payloads are not rewritten. Validated UTF-8 TXT, PDF, JPEG and PNG files are supported (10 MB each;
five/message; 100/ticket; 200 MB per person and day). Apply additive migration `011_attachment_formats.sql`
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
the limitations guide.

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
closure. Concurrent or repeated runs use transactional action keys. Resolve
rechecks policies and ticket state after routing and escalation.

Run a bounded batch of up to 100 tickets against the explicitly configured local
database using `pnpm automation:run --confirm-automation`. In the approved image,
the equivalent command in `/app` is
`node scripts/run-automation.mjs --confirm-automation`. Local Compose automation
is kept in `.neander/compose.automation.yaml`, separate from the single-service
Publish recipe. Run it explicitly with:

```sh
docker compose -f .neander/compose.yaml -f .neander/compose.automation.yaml --profile tools run --rm automation
```

This local command runs a single SLA batch. The managed schedule calls the
workspace-signed HTTPS endpoint described above.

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
live email delivery is not claimed. Scoped satisfaction reporting is available in Reports.

## Files, search and team replies

A file is sent to the server as soon as it is added to a message and waits in
`pending_files`, where only its author can use or remove it. Sending the message
moves its files to the ticket in the same transaction. Files that are never sent
are deleted after one day. Pictures also get a small copy without camera data for
the conversation; the download stays the original. Files are stored in PostgreSQL:
plan database storage and backups for them, and keep request bodies of 10 MB plus
form overhead possible in front of the app.

Migration `020_search_replies_files.sql` adds the word index for messages. Creating
it reads every message once, so allow time for it on a large database. Searching
uses the same visibility rule as the ticket list, and never shows customers that a
private note matched. Replies for the whole team are under **Settings → Team
replies**; administrators and managers change them.

## Sign-in

People sign in with their email address and password. One app holds one company, so
the server finds it by itself and ignores a workspace that an old form or saved
bookmark still sends. If a database ever holds more than one company, the sign-in
and recovery pages ask for the business workspace as well, and the server refuses a
request without it. It never guesses a company. First setup makes the help centre
address from the business name, or takes `RESOLVE_INBOUND_WORKSPACE` when that is set.
