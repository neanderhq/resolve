# Resolve phase-one security handover

## Published release checkpoint — 2026-11-25

Authoritative coordinating-session facts: [PR #7](https://github.com/neanderhq/resolve/pull/7)
was squash merged normally, **no override**, with **policy/app/production success**.
Merged and **DEPLOYED** commit `568fa8a56b39dc0b8de8e7793847a92a1fc8180e`;
deployment `dep_f5bc2fa50c609482d075bbecb6169ced`: **live**, `deployed: true`,
**provider verified**. These facts supersede conflicting historical notes below.

Public https://resolve-ymql.apps.neander.ai/help/resolve was actually browser-rendered:
**Resolve help**, **How can we help?**, **zero matching articles**. The old workspace
error is no longer present; authenticated production desktop flows remain untested.
**R-041 stays open**: fresh authenticated email → exactly one ticket, customer
download identical to the original bytes, and signed-out denial are **not tested**.
No secure QA/customer session or inbox access is available. Owner/mail administrator
must privately supply those and the **exact receiving address**, which is unavailable;
do not invent it or infer it from the public URL.

Remaining blockers and owner actions:

- Owner/mail administrator: provide secure QA/customer/staff sessions and controlled
  inbox access; complete the fresh R-041 checks, scheduled staff reply received in
  Gmail and customer reply on the same ticket. Dedicated-QA recovery must verify a
  different password, old-password rejection, used/expired-link rejection and old-session denial.
- Platform/scheduler and database owners: scheduled-worker and isolated backup/restore
  execution are **unsupported in exposed deployment tools**. Supply an approved
  execution mechanism and isolated restore target with email/jobs disabled. Costs
  are **unknown**; obtain exact costs and approval first. No provisioning performed.
- Platform owner: managed preview is **unconfigured**; this fresh checkout lacks
  dependencies, environment and QA credentials. **No preview URL** is available.
  Supply approved configuration/access; coordinator must use the managed-preview
  tool for desktop HTTP/rendered smoke and authenticated checks.
- Owner: repository `**/*.zip` search found **no ZIP**. **Please supply the existing
  handover ZIP location** for the walkthrough, bug/acceptance report, sanitized
  screenshots/logs and sample CSVs. No duplicate ZIP created; handoff is **not final**.

### Android manual checks — not run

1. Open production **https://resolve-ymql.apps.neander.ai** in Android Chrome;
   visit `/help/resolve`, check heading/search/layout and record device, OS/browser,
   date and revision. Once secure roles are supplied, sign in as customer, create
   a unique QA ticket with a small `.txt` file, reply and check keyboard/scrolling.
2. In a separate staff session, reply, add a private note and resolve. Customer
   must see only public content and reopen an eligible ticket. Compare downloaded
   file bytes to the original; sign out and confirm protected download denial.
3. Repeat at the exact managed-preview URL **once supplied**, never phone localhost.
   Record preview/production separately; share sanitized evidence privately. The
   email, scheduler, recovery and restore gates above require separate evidence.

Documentation only: no tests rerun, source/config changes, secrets or signed URLs,
commit, push or new PR. Validation covers documentation format only.

## Current release handover — 2026-11-23

Source HEAD confirmed by native Git: **ab09b96b88aa431c110df1b7de6ec01334d96204**.
Existing [PR #3](https://github.com/neanderhq/resolve/pull/3) has that exact pushed
head, base `neander/solace-minted-quiver` while PR #2 is open. Parent's single
authenticated CI inspection found **policy/app/production success**:
[run 45184570248](https://github.com/neanderhq/resolve/actions/runs/45184570248).
No duplicate PR, refresh, merge or publication; maintainer approval was not found.
Repository remains private. Older scope/backlog and pending-preview notes below
are historical and superseded by this checkpoint where they conflict.

R-034/R-035 are **fixed and focused-retested**: Reports navigation accounts for
its decorative accessible-name prefix, and form-scoped exact combobox/textbox
names handle select options and populated CSV text without weakening assertions.
Passing command, exit 0:

```sh
NEANDER_TEMPLATE_IMAGE=resolve:reporting-operations-17441d4 pnpm test:production --operations-only
```

Evidence: `artifacts/reporting-operations-release/operations-textbox-retry.log`.
Earlier navigation/select/textarea failures remain in the bug sheet and existing
`fresh-image-operations.log` / `operations-combobox-retry.log`. The journey passes
CSV samples/import/export, departing reassignment, ticket/file archive/restore,
original status and file bytes, audit, and role/business isolation. No new suites,
builds, preview lifecycle, database or Git mutations ran in this documentation action.
All source/setup, including existing Next-generated `next-env.d.ts`, is preserved.

### Available environments and exact owner actions

- Managed preview launched through Neander: **http://127.0.0.1:3000/**. Parent
  fresh `preview_status`: **HTTP200 PASS**; visual snapshot: **Resolve sign-in
  PASS**, with visible setup warning. Authenticated sign-in/ticket/Reports is
  **Blocked**: running preview lacks `DATABASE_URL` and an approved role session.
  This localhost URL is local preview evidence, not a published or phone URL.
- Active project **`proj_57357caf9f38`** read-only inspection: empty deployment
  history, **`No active deployment is selected.`**, no published URL/domain.
  Environment inventory **`modules:[]`**, no verified/candidate version. Approved
  secret presence elsewhere cannot be established. Owner/platform must reconcile
  reported existing staging with this project or select the proper existing
  staging project, then securely connect approved environment and existing role
  accounts, matching `APP_ORIGIN`. **Do not bootstrap existing staging or create
  a new service.** Review backup and explicit migrations through 010 before any
  approved migration; startup never migrates/seeds.
- Live email attachment round trip and password recovery: **Blocked / not run**.
  Owner/mail admin privately supplies controlled inboxes plus approved roles,
  verifies existing sender and inbound/webhook settings (`RESEND_API_KEY`,
  `EMAIL_FROM`, `RESEND_RECEIVING_DOMAIN`, `RESEND_INBOUND_ADDRESS`,
  `RESEND_INBOUND_TENANT_ID`, `RESEND_WEBHOOK_SECRET`, exact `APP_ORIGIN`). Use
  [existing provider/worker contract](live-verification-access.md). Record actual
  incoming attachment → ticket, staff reply received, customer reply on original
  ticket; record recovery receipt/reset with a different password, old-session
  revocation and used/expired-token rejection. Provider acceptance is not receipt.
  Protected outbound links are implemented; outgoing MIME attachments are not.
- Scheduler/managed restore inventories are **not exposed by available tools**;
  this does not prove existing jobs/backups absent. Scheduler owner identifies
  existing jobs, image/identity/cadence and run evidence; verify routing, active
  agent round robin, escalation, follow-up and closure-review notices. These are
  private staff reminders, not automatic closure/customer mail. No live run yet.
- DB owner supplies an approved backup, isolated restore destination with
  **mail/jobs disabled**, restore access and cost approval if applicable. Verify
  conversations/configuration/access denial and protected-file checksum/bytes
  before enabling any integration. Managed restore has not run. No provisioning.
- Maintainer review/publication approval is outstanding. Preserve protected-main
  checks and PR review; no publication until approved. Published URL: **none
  established**. Neander account email: **unknown**; request it privately from
  the account owner, never infer it from local paths or Git identity.
- Earlier wallet/credits failure recovered this turn (skills worked); it is a
  historical issue, **not a current release blocker**.

### Operations walkthrough and preserved local evidence

Staff navigation → **Reports** (`/reports`): current authorized nonmerged,
nonarchived tickets only; hidden records are removed before aggregates/exports.
Backlog is New/Open/Pending customer, age buckets <1, 1–<7, 7–<30, 30+ days;
workload is backlog by assignee. Response/resolution means use **wall-clock
minutes**, unlike business-minute SLA targets. Response denominator is tickets
with a marked human public reply. Resolution uses currently resolved/closed
records with latest resolution timestamps, not per-cycle durations. Satisfaction
counts all eligible cycles: answered/invited, rating sum/answered, ratings 4–5 /
answered. No answers gives no mean. SLA pending targets are not passes; reopens
use durable transition history (older missing history is not invented).
Reports fail explicitly above **10,000 visible tickets**; CSV pages have **100**
rows, with formula-leading cells escaped. This is not a ticket/customer storage cap.

Administrator → **People & teams → Operations & audit** (`/manage/operations`):

1. Download existing samples `/samples/organizations.csv`, `/samples/contacts.csv`,
   `/samples/staff.csv`; exact headers respectively `name`,
   `name,email,organization`, `name,email,role`. Import organizations before their
   contacts. UTF-8, up to **100000 bytes**, **1–500 data rows per batch**; exact
   headers, valid same-business references and unique normalized identities.
   Invalid/duplicate rows reject the entire batch with row errors; imported users
   have no password until approved recovery/setup, with no automatic mail.
2. Departing staff → choose replacement belonging to all assigned groups (ungrouped
   triage requires admin) → **Reassign and deactivate**. All assigned tickets,
   including archived/completed, and article ownership move atomically; history is
   retained, account disabled, memberships removed and sessions/recovery revoked.
3. Expand ticket/file → Archive or Restore. Archiving hides the conversation
   family from reads/search/reports/downloads/inbound and pending mail/automation;
   restore keeps original lifecycle/grants/bytes, does not reopen or resend
   suppressed mail. Archive is not an SLA pause. Stale versions conflict.
   Knowledge base revision restore creates a **new draft**, published separately.
4. Audit lists immutable same-business operation events (25 rows/section/page);
   import audit stores counts, not credentials/upload contents. Recovery uses
   the existing active admin's approved mail flow (30-minute token); no default
   password or bootstrap bypass. If mail/all active admins are unavailable, owner
   and authorized DB operator must approve a backed-up, reviewed recovery procedure
   preserving accounts/history; no ad hoc reset is authorized by this handover.

Reuse `artifacts/reporting-operations-20261123/operations-phase.log` (**8/8**)
and earlier SLA/knowledge full-suite logs below. Reports reconcile agent **3**
tickets/backlog **2**, admin **5**/backlog **3**, response **90/2=45 minutes**,
resolution agent **120/1=120**, admin **360/2=180**, satisfaction **3 invitations /
2 answers / rating sum 6 / mean 3 / 1 positive**, and **1 reopen**. Pagination:
**125 inserted / 128 visible**, **25/page / 6 pages**, insertion **18ms**, reads
**143ms**; CSV **100+28 rows / 25ms**; **4 writers / 1 commit / 3 conflicts / 19ms**.
Small synthetic measurements do not establish production capacity.

Local `recovery-retry.log` in the same directory: Postgres **17.11**, **39 tables /
54 rows**, **111419-byte dump**, **52-byte protected file**, SHA-256
`1b26097b4144ae01430d9f93e301eacc968003812cd826f407f5045f69c8ca15`,
byte-identical restore with conversation/database configuration and restored access
denial; dump/restore **518ms**, total **3498ms**. Keep initial `recovery.log` and
`operations-phase-initial.log`. This is disposable local database evidence, not
managed/PITR/offsite or external-secret restoration. Broader attachment formats,
remaining unverified workspace controls and live/device gates remain incomplete.

### Exact owner phone check after access is approved

Owner/platform first provides the **eventual approved reachable HTTPS preview or
published URL** and approved existing customer, colleague, group agent/manager,
admin and nonmember/second-business role access through the private credential
channel. Do not use localhost on the phone or share passwords/tokens in evidence.

1. On an actual iPhone/Android, open that exact URL in Safari/Chrome. Record URL,
   revision, device/OS/browser/version/date and whether preview or published.
   Capture sign-in and any setup warning; sign in as approved customer.
2. Create a uniquely named synthetic ticket, add a permitted `.txt` file, open
   its thread, reply and reopen an eligible resolved ticket. Capture customer
   inbox/thread with no private note; check keyboard, buttons and horizontal scroll.
3. In a separate role session, agent opens permitted ticket, adds public reply
   and private note, resolves; capture staff thread and **Reports** with CSV link.
   Customer must still see only public conversation. Never attach real data.
4. Admin grants then revokes colleague access; reload colleague's existing
   session and capture denied view after revocation. Repeat direct ticket and
   Reports URLs as nonmember/second-business role; capture denial without secrets.
5. Sign out, confirm protected pages require sign-in. Send sanitized screenshots
   (sign-in, customer inbox/thread, staff thread, Reports, grant/revoke denial,
   narrow layout) privately with Pass/Partial/Blocked and bug/retest details.
   Phone testing and published desktop testing are **Not run** until performed;
   authenticated preview and live email/scheduler/restore remain separate gates.

## Section 2 knowledge and satisfaction — 2026-11-23

Latest scope starts at committed `5005d01`, superseding historical no-expansion
stopping notes. SLA/core/setup and migrations 001–008 are preserved. This worker
does not commit/push/publish; the parent owns the next coherent reviewed checkpoint.

Apply additive migration **009** explicitly on the approved database (backup and
review first). Startup never migrates/seeds. No new runtime service, dependency,
secret or Compose requirement is introduced. Migration is included by the existing
image's migrations/lib copies. Use the existing restricted runtime identity with
the new tables' required privileges, not DDL credentials in the web process.

Walkthrough:
1. Staff: navigation → Knowledge base → add category → New article. Choose title,
   category, active same-business staff owner and visibility; enter plain text.
   All staff draft/review; managers/admins publish/archive/restore. Saving a published
   article as draft/review removes it from help until republished. No unsafe HTML
   is interpreted. Staff knowledge access is business-wide, independent of ticket
   group membership; it does not grant any ticket access.
2. Anonymous: `/help` → business workspace → public help. Signed-in navigation →
   Help centre adds published customer articles for that business; staff also see
   published staff articles. Search literal title/body text and filter categories;
   results are 25/page. Draft/review/archive/revisions never enter customer help,
   category metadata, HTML or RSC responses. Unknown or forbidden article URLs 404.
3. Revision history: expand a saved version; managers/admins restore as a new
   draft with the old title/text/visibility/category/owner. Original snapshots are
   database-immutable. The owner must remain active staff. Restore and saves use
   the editor's expected version; stale writes fail with a reload message. Review
   and publish separately. Archive is reversible via revision restore.
4. Customer requester: after an active ticket is resolved, its signed-in detail
   contains one satisfaction invitation for that cycle. Pick **1–5**, optional
   **2,000-character** comment; submit. Exact normalized retries are safe; altered
   retries are 409. Shared customers, foreign businesses and staff cannot retrieve
   or submit answers. Feedback is not a conversation message or email payload.
5. Reopen and resolve again: a second invitation appears, with the first answer
   and timestamp unchanged. Repeated resolve/closing does not add invitations.
   Eligibility requires an active customer requester and a nonmerged ticket;
   old pre-migration resolutions are not backfilled. **Actual invitation delivery
   is portal-only, not email**; no satisfaction mail job can duplicate delivery.

Final local verification completed on 2026-11-23:
- `pnpm verify`: types, lint, **32 Node tests**, **7 policy tests**, build pass.
- `node scripts/verify-phase.mjs --knowledge-only`: **7/7** fresh Postgres cases
  pass, including role gates on published edits, inactive historical-owner restore
  rollback, close/merged/inactive eligibility, competing answers and revoked sessions.
  Preserved earlier full `pnpm test:phase` evidence is **34/34**; unchanged core/SLA
  cases were reused, not rerun or relabelled as a fresh 36-case full phase run.
- Fresh **uncached** production build, entrypoint **1/1**, packaged worker,
  focused knowledge Chromium and **full default production Chromium** all pass.
  Full run retains prior permissions, retry, draft, attachment, merge, read-only,
  no-duplicate, SLA, restart and responsive assertions alongside this section.
- R-032's saved relative-303 redirect fixes help entry behind an internal proxy
  host. R-033's browser correction expands collapsed Revision 1 before restoring,
  including after reload; stale/conflict and successful immutable-restore assertions
  are unchanged. Both initial failures and passing retests are retained.

Exact image: `resolve:knowledge-satisfaction-20261123`,
`sha256:025a8fb18e472eda4cd3ae64094c36c9d3458c48acc954cea9467a153695ce23`.
It runs non-root as `node` in `/app` with directly verified Node `v24.22.3`;
build uses pnpm `11.18.0`. Application/worker source did not change after build;
only host-side tests and docs changed. Host checks/Chromium use supplementary
Node `v24.4.1` / pnpm `11.18.0`, not the local pinned Node; no host runtime repair
was attempted. No dependency audit was rerun. No new runtime/Compose requirement.

Production commands use `NEANDER_TEMPLATE_IMAGE=resolve:knowledge-satisfaction-20261123`
with `python3 scripts/test_entrypoint.py`, `pnpm test:worker`,
`pnpm test:production --knowledge-only`, then `pnpm test:production` (no focus flag).
Build command: `docker build --no-cache -f .neander/Dockerfile -t resolve:knowledge-satisfaction-20261123 .`.
Evidence under `artifacts/knowledge-satisfaction-20261123/`: `verify-final.log`,
`knowledge-phase-final.log`, preserved `phase.log`, `image-build.log`, `entrypoint.log`,
`worker.log`, `knowledge-browser-final.log`, `production.log`, `runtime.log`.
Initial failures: `knowledge-browser-initial.log` (proxy redirect) and
`production-initial.log` (collapsed restore control). These are local disposable
database and synthetic-provider results, not managed preview or live acceptance.

Test credentials remain in isolated fixtures/ignored local files; use the existing
secure-role access procedure, never publish credentials or screenshot secrets.

Historical section-2 backlog (superseded by the current checkpoint):
reporting/denominators and satisfaction reports, validated
staff/contact/organization CSV import and samples, safe authorized exports/audit,
departing-agent reassignment/admin recovery, ticket/file archive/restore, approved
backup and byte-identical file restore, operational pagination/concurrency/load,
live email/password recovery/scheduler, managed preview, approved publication and
actual phone. Section 2 does not certify those items. No new PR/CI result or
published URL/Neander account identity is asserted.

Historical section-2 managed preview handoff (now launched as recorded above): `pnpm dev`, cwd
`/Users/alireza/neander-projects/resolve-neander-worktrees/solace-minted-quiver`,
expected local URL `http://127.0.0.1:3000`. Parent must use Neander's managed
preview tool for desktop HTTP/rendered checks, with approved database/roles,
migration 009 and exact APP_ORIGIN. Capture help search/article/editor and two-cycle
requester feedback with synthetic names, separately from container/phone evidence.

## Current local SLA checkpoint — 2026-11-23

The saved SLA/automation migrations 007/008, worker/runtime changes and all other
uncommitted work are preserved. This bounded worker changed regression coverage
and evidence only, with no Git/PR/publication mutations. The broader user-approved
continuation and later product sections belong to the coordinating workflow;
older stopping notes below are historical, not a new restriction on that scope.

- Merge-note assertions target persisted `article.message` records and still
  require exactly one note. The other matching textarea was saved personal canned
  text, not a revived sent draft (R-030). Saved canned text, private attachment
  access, customer exclusions, read-only secondaries and duplicate checks remain.
- Sent-draft resurrection was not reproduced (R-031). The existing composer
  removes its tab entry before confirmed navigation; no application cleanup
  change was necessary. Public/private account drafts, tab recovery, editor body
  and mentions remain empty after success, away/back navigation and reload.
  PostgreSQL separately verifies deletion after fresh reads/sign-in/replay, with
  one message, submission and notification for each kind.
- Lost save/send responses still recover original payloads/keys across reload
  and session expiry. An unsent edit survives reload but cannot change an
  unconfirmed send; explicit original-text restore and re-login safely recover
  its result without another draft save. In-flight editing stays disabled.
  Existing public retry checks still prove one recovered document GET/200,
  one message/submission and one queued item per authorized To/CC recipient;
  changed-payload key reuse is rejected. R-028's saved assignment wait passes
  with response/navigation/UI/database assertions in the full suite.

All required local commands exited **0**:

```sh
pnpm verify
pnpm test:phase
docker build -f .neander/Dockerfile -t resolve:sla-checkpoint-20261123 .
NEANDER_TEMPLATE_IMAGE=resolve:sla-checkpoint-20261123 python3 scripts/test_entrypoint.py
NEANDER_TEMPLATE_IMAGE=resolve:sla-checkpoint-20261123 pnpm test:worker
NEANDER_TEMPLATE_IMAGE=resolve:sla-checkpoint-20261123 pnpm test:production
```

Verify passed types/lint/**29 Node tests/7 policy tests/build**; phase passed
**29/29**, including **6 SLA/automation** cases; entrypoint passed **1/1**.
Packaged mail-worker crash/restart/replay/revocation/protected-file checks and the
**full default Chromium suite** passed, including the SLA journey. No focused
flag substituted for the full run. Exact logs are under
`artifacts/sla-checkpoint-20261123/` as `verify.log`, `phase.log`, `image-build.log`,
`entrypoint.log`, `worker.log`, and `production.log`; `baseline-production.log`
records the earlier passing full baseline on `resolve:sla-ui-check`.

Fresh image:
`sha256:30e5cd7e229b73a3c1f4aa969e4f55964f1edf7b06593d3123a353aae36a2c1c`.
The application/worker run pinned Node **24.22.3** and build with pnpm **11.18.0**;
the direct image runtime query returned `v24.22.3`. Host Node **24.4.1** /
pnpm **11.18.0** checks are supplementary. No retry of the locked host runtime
installation was made. Tests use disposable PostgreSQL and synthetic provider
responses, not customer data or live inbox delivery. No new CI result is claimed.

SLA rules remain those in README: target **business minutes** by priority/tier/
group, IANA-zone calendars/holidays, pending-customer pauses, preserved elapsed
time/breaches on changes/reopen, and first **human public** reply only. Opt-in
automation routes active agents round robin and escalates once; follow-up and
closure-review notices use **wall-clock minutes**, stay private and never close
a ticket or email a customer automatically. No live scheduler was provisioned.

**Next owner actions / separate acceptance gates:**

- Parent: use Neander's **managed preview tool** for a desktop HTTP/rendered smoke
  check against this chat's current app. Launch command `pnpm dev`, cwd
  `/Users/alireza/neander-projects/resolve-neander-worktrees/solace-minted-quiver`,
  expected local URL `http://127.0.0.1:3000`. This worker did not start a preview.
  Platform owner supplies the approved database, explicit migrations/role access
  and exact APP_ORIGIN; Neander supplies its real managed browser URL.
- Parent/platform: use the approved configuration the user reports already
  available in Neander to verify sender/inbound routing, provider/webhook secrets,
  controlled inboxes and scheduler identity/cadence for live email/recovery/
  automation; follow `live-verification-access.md`. This worker did not inspect
  platform secrets or attempt live runs; local-only evidence does not establish
  missing credentials. Do not provision or spend without approval or log secrets.
- Maintainer/owner: later product scope, coherent commits/review/CI and authorized
  publication remain outside this delegated operation. Published URL, Neander
  account email and actual-phone evidence were not obtained or invented.

## Follow-on slice — 2026-11-22

Current branch: `neander/lifecycle-collaboration-email`, stacked above PR #2's
`neander/solace-minted-quiver` at `15f5b3a`. The sections below this addendum record
the earlier security work, not a claim that no follow-on features now exist.
No accounts, saved setup, original migrations or permission assertions were
discarded. No commit, push, real database mutation, service provisioning or shell
preview server is part of this action.

- Explicit migration 003 preserves original records and adds New/Open/Pending
  customer/Resolved/Closed, resolution details/timestamps, optimistic versions,
  linked follow-ups, per-account drafts, submission dedupe, CC and outbox tables.
  Review/back up first; migration is never automatic on app startup.
- Close is manual staff-only after the configured delay (24 hours default).
  Reopen is allowed through 168 hours inclusive from closure or resolution.
  An expired resolved reply or a reply to Closed creates a follow-up only for
  the authenticated requester: ungrouped admin triage, no copied grants/private
  notes/files. Closed staff replies and notes are rejected; links grant no access.
- Reply/note/status/assignment mutations require the current ticket version and
  matching actor ID. Conflicts return 409 rather than overwriting. Public replies
  and notes use an actor-bound submission UUID: exact replay returns the previous
  result after fresh authorization; altered content with that key is rejected.
- Public and private-note drafts are stored separately by business/ticket/user.
  Save draft explicitly before leaving; send first saves the draft. Database-saved
  drafts survive rejected sends and session expiry; another account or revoked
  user cannot read/send them. Unsaved offline edits remain only in the current
  tab, not browser storage. Draft-version conflicts never silently overwrite.
- To is the active requester. Administrators may add/remove CC only for active
  same-business customers with an existing explicit person grant. Organization
  membership, organization grants and email domains are not sufficient for CC.
  Recipients and delivery summaries are staff-only; no participant action creates
  an access grant. Removing CC stops future delivery but does not revoke a separate
  person grant; revoke that grant explicitly when access should end.
- Staff public replies queue one transactional mail item per recipient; notes and
  drafts never queue mail. The server-only injected transport rechecks access,
  suppresses revoked recipients, bounds attempts/timeouts and uses a stable
  provider idempotency key. It distinguishes queued/failed/accepted/suppressed;
  accepted is not inbox receipt. The UI shows safe delivery errors, never raw
  provider responses. No provider adapter, automatic runner or dispatch endpoint
  is connected. Tests use only injected synthetic transport, not a mail provider.

Local verification and current limitations are recorded in the
[acceptance checklist](acceptance-checklist.md). The full requirements remain
intact. Final local checks passed: `pnpm test:phase` (18 tests), `pnpm verify`
(types/lint/10 Node tests/7 policy tests/build), 10 Node tests under pinned
Node 24.22.3, fresh pinned-container build, entrypoint and full Chromium. The
host-driven checks used Node 24.4.1; the application container used pinned
24.22.3. Initial harness failures were corrected and rerun (R-021); no new GitHub
CI result is claimed. Inbound opaque routing, sender authorization, unknown-sender triage,
signed replay-protected callbacks, attachments, real round trip/recovery inbox
delivery and scheduler integration are **not implemented or accepted** by this
slice. Nor are mentions/canned replies/presence, merges or full audit/export/SLA
scope. See [exact owner access and provider-contract gates](live-verification-access.md).
The parent must use managed preview for desktop smoke; published and actual-phone
checks are separate. Leave review, branch publication and PR creation to the
coordinating workflow.

## Historical security handover

Updated 2026-11-22; existing branch `neander/solace-minted-quiver` and saved
uncommitted implementation/setup preserved. Security work remains **in progress**:
tests and managed preview follow in separately declared actions. No commit, push,
PR, publication, provisioning, credential output, real database change or preview/
server management occurred in this action. No later product features implemented.

## What changed

The old central rule exposed every business ticket to all staff and every
organization ticket to all its customer members. Core reads and writes now share
an explicit ticket policy: admin business-wide; managers/agents member-group or
explicit person grant; customers own/person-granted/explicit organization-ticket
grant. Organization membership and matching email domains alone never authorize.

The patch adds a genuine manager account role and profile/creation UI, administrator
person/organization ticket grant controls, scoped queues/counts/directory/intake/
assignment lookups, and server checks for every current mutation. Non-admin staff
cannot move a ticket to another group or ungrouped triage to escape scope. Account,
organization, group, membership and grant administration is administrator-only.
Managers deliberately have the same conservative core-ticket scope as agents,
not implicit administrator privileges. Customers never receive private notes.

See [role matrix and migration policy](permissions.md) and the
[full requirements/checklist](acceptance-checklist.md). The entire supplied text,
acceptance edge cases, workflow and excluded scope are recorded there. It is not
missing, and later features remain requirements rather than implemented claims.
The only issue spreadsheet is [bugs.csv](bugs.csv).

### Corrective review batch (2026-11-22; retest pending)

- R-015: validated UUIDs are lowercase before the own-account comparison and
  database mutations. The regression submits the sole admin's uppercase UUID and
  checks rejection, active account preservation and continued session access.
- R-016: authentication now locks the user before the session, matching password
  reset, and checks the session again under its lock. The new isolated integration
  case pauses an actual reset with a database trigger/advisory barrier, observes
  the authenticated read waiting on the reset using PostgreSQL blocking PIDs,
  then releases it and requires successful reset, read denial and session
  revocation. This is controlled overlap, not a sleep-only concurrency test.
- R-017: overlapping `customer@example.invalid` and
  `othercustomer@example.invalid` fixtures remain unchanged. Forbidden contact
  UUID and exact decoded email are checked independently in rendered records,
  full DOM, the full HTTP HTML/inline RSC body and a standalone RSC response.
  Harbor admin's permitted overlapping contact must remain present as a positive
  control, including its UUID in the DOM and server payloads.
  Matcher regressions cover hidden fields, escaped payloads and UUID-only leaks.
  Failures identify role/URL/status and write sanitized metadata plus a masked
  screenshot in `test-results/permission-failure.*`; no raw HTML, headers,
  cookies, credentials or tokens are saved. These artifacts do not exist until
  a later failing run generates them.

All three fixes are source changes, **not verified passes**. No verification
suites, runtime repair, preview lifecycle or database operations ran in this
corrective action. No new runtime requirements or migration were introduced.

## Migration and existing accounts

- Migration 001 remains unchanged. New `migrations/002_ticket_permissions.sql`
  adds manager to the role constraint and creates two initially empty grant tables
  with business-scoped foreign keys and administrator attribution.
- No accounts, IDs, password hashes, records, conversations, organizations,
  memberships or sessions are replaced, deleted, reseeded or promoted. Bootstrap
  still refuses a database that already contains a business.
- Maintainer backs up and reviews first, pauses traffic for coordinated schema+
  application deployment, then explicitly runs `pnpm db:migrate` using a direct
  DDL-capable approved connection. Startup never migrates or seeds automatically.
  This worker did not run it. Do not edit an applied migration or auto-backfill grants.
- Loss of old implicit access is intentional: admins route existing ungrouped
  triage or add individually reviewed grants. Existing group members retain their
  grouped tickets; existing requester ownership remains. No rollback to the old
  insecure application. Further schema changes must be reviewed forward migrations.
- Revocation is evaluated on each operation. Shared read/exclusive core-write
  advisory locks coordinate group/grant changes. After a revocation commits, the
  same logged-in browser's next operation is denied unless another valid access
  path remains. Previously delivered data cannot be recalled. Writes serialize
  per business; real concurrency/load timing is still Not run.

## Current acceptance and evidence

| Area | Status | Evidence / limit |
| --- | --- | --- |
| Source change: role matrix and backend permissions | Partial | Central policy, scoped lookups and grant UI implemented; no runtime verification this action |
| Account-preserving migration | Not run | Explicit migration plus old-schema upgrade/repeatability assertions added to isolated integration tests |
| Permission matrix | Not run | Real-role fixture additions and integration/HTTP/Chromium cases added; not executed |
| Types/lint/unit/policy/build | Not run | Deferred to declared verification action |
| UUID self-deactivation and reset/read overlap regressions | Not run | Corrective review cases added; require pinned-runtime execution |
| Updated production image/Chromium/entrypoint | Not run | Must build a fresh image; older image results do not cover new code |
| Managed preview desktop | Not run | Parent/coordinator must use its managed preview tool for current chat app HTTP and rendered smoke |
| Approved published app | Not run | Not authorized/launched; normal CI and maintainer review remain intact |
| Actual phone | Not run | Requires managed URL and secure role access; steps below |
| Managed database/recovery mail | Blocked | Approved platform access and owner-controlled sender/provider/real inbox needed |
| Full product delivery | Partial | Only accounts/core ticket implementation exists; later phases explicitly deferred |

Latest pre-correction evidence (not acceptance):
`artifacts/permissions-verification-20261122T170502Z/verification-notes.json`
records `pnpm verify` exit 0 and `pnpm test:phase` exit 0 (16 integration tests),
but the local launcher silently used Node **24.4.1**, not pinned **24.22.3**.
The fresh `resolve:permissions` image used Node 24.22.3; build and entrypoint
exited 0, while production Chromium exited 1 at the old raw-email assertion
(`scripts/permission-browser.mjs:47`). Later browser grant/revocation cases did
not execute; no failing-role/payload evidence established whether this was only
the substring collision. Those artifacts and that image predate this corrective
batch and cannot certify it. Local runtime remains **Blocked** (R-001); parent
setup must supply the exact pin without silent fallback before separate checks.

Older baseline evidence only: the previous handover reported `pnpm verify` exit 0
(5 Node / 7 Python checks plus build), `pnpm test:phase` exit 0 (15 Postgres
integration tests), Docker image build exit 0 and built-container Chromium exit 0.
These results predate this security patch and are not reused as current passes.
That handover reported host Node 24.4.1 versus pinned container Node 24.22.3 and a
local mise/GPG installation issue; the corrective action did not reinstall
runtimes. Keep `mise.toml`, setup instructions and lockfile.

The previous harness startup failure (temporary Postgres init socket mistaken for
final readiness) and subsequent 15/15 retest remain historical entries R-008/R-009
in the bug sheet. Current tests retain TCP readiness and isolated generated
credentials. No live email is used. Provider transport simulation is not inbox
receipt, managed preview, published evidence or actual-phone evidence.

## Separate verification action (not executed here)

From this worktree, using Node **24.22.3** and pnpm **11.18.0**:

~~~sh
pnpm verify
pnpm test:phase
pnpm audit --prod --audit-level high
pnpm exec playwright install chromium
docker build -f .neander/Dockerfile -t resolve:phase1 .
NEANDER_TEMPLATE_IMAGE=resolve:phase1 python3 scripts/test_entrypoint.py
NEANDER_TEMPLATE_IMAGE=resolve:phase1 pnpm test:production
~~~

The integration and production harnesses create disposable Postgres 17 containers,
replace inherited DATABASE_URL with an isolated localhost `resolve_synthetic`
database, and clean up their own containers/volumes/network. They must never target
customer data. Production testing intentionally starts temporary test containers;
that is for the later verification action, not authorization to manage preview.

Integration coverage adds same-business guessing, staff inside/outside groups
including managers, second-business roles, customer organization with/without
explicit grant, direct sharing, grant/membership/account revocation, all current
record writes, admin-only management, lists/counts/directory/assignment lookups,
and private-note exclusion. Browser coverage uses real sessions, pages and HTTP
mutation requests, grant/revoke UI, scoped intake/queues/directory, routing denial,
and account revocation. Existing recovery and core lifecycle cases remain.
Generated screenshots (not generated this action) include
`test-results/ticket-explicit-grants.png` and
`test-results/manager-permissions-desktop.png` in addition to existing
signin/inbox/ticket desktop/mobile and people-mobile images. Do not upload the
ignored private role-password JSON as evidence. Record commands, exit codes,
versions, datasets, failures and retests in the checklist and bug sheet after running.

## Owner/platform dependencies — no provisioning or spend authorized

| Dependency | Exact owner action before use | Current boundary |
| --- | --- | --- |
| Neander account/preview/publish | Platform owner supplies authorized account email, role access, current managed URL, approved deployment revision and confirms protected-main/review-compatible flow | Email/managed/published URL not supplied in this action; parent handles managed preview; no paid plan/custom domain required |
| Neander database | Platform maintainer provides approved isolated staging Postgres/Neon DATABASE_URL through secret settings, verified TLS, direct DDL migration access and restricted web runtime access; review backup/recovery policy | No credentials inspected/output; no database provisioned or changed |
| Password recovery | Owner approves existing/new provider and any cost before action; supplies server-only RESEND_API_KEY plus exact verified Resolve display-name EMAIL_FROM and a controlled real recipient inbox | Resend transport integration exists; no real inbox result claimed |
| Two-way ticket email | Owner chooses/approves provider, exact outbound sender/reply address and inbound address/domain/route; provides required DNS permissions, send/receive scopes, webhook signing secret, callback configuration and controlled sender/recipient inboxes | Not implemented; provider-specific inbound credential names cannot be finalized before provider selection; do not create an account or buy a domain |
| APP_ORIGIN | Platform maintainer sets exact browser origin (HTTPS except localhost), matching the managed/published URL | No guessed production origin; origin validation remains enabled |
| Scheduler | Platform owner confirms existing Neander scheduled-job mechanism, authenticated caller identity, cadence/time zone, retry/lease ownership, limits and any cost | Later phase; no new scheduler/service provisioned |
| File storage | Platform owner approves private storage location, server identity, signed access, MIME/size/retention/scanning/versioning and backup budget | No storage provider/account provisioned; file features deferred |
| Licensing/access/cost | Owner/maintainer reviews dependency licenses and service terms before external service use or release; authorizes any cost or expanded access first | Repository remains private; no licensing/privacy/release flags changed |

## Walkthrough and actual-phone checks

1. On an approved isolated acceptance DB, maintainer migrates explicitly; bootstrap
   only if no business exists. Create admin, manager, agent, customer and colleague
   accounts plus another customer organization and second synthetic support
   business. Share unique initial passwords or recovery access privately, never in
   screenshots, logs, chat or bug CSV. Local fixture CLI still refuses remote or
   nonempty databases; generated credentials stay ignored and mode 0600.
2. Customer creates a ticket: it enters ungrouped admin triage. Admin routes it to
   Customer care; its member manager/agent can reply, note, assign within that group
   and resolve. Nonmembers and second-business staff must get unavailable/404.
   Customer sees public replies and can reopen, never sees private notes.
3. A same-organization colleague initially cannot access the URL. Admin explicitly
   grants Atlas organization on that ticket; colleague can read/reply/resolve/reopen
   public flow. Revoke and reload in the same session: unavailable/404 again. Repeat
   person grant and revoke for a nonmember agent/manager; cross-group routing stays
   forbidden. Remove group membership and confirm next read/write/queues/lookups deny.
4. Parent/coordinator: use the managed preview tool for the current chat's desktop
   HTTP smoke, rendered sign-in and scoped role flow, with exact APP_ORIGIN. Record
   the actual managed URL and evidence before asking the owner to test. Do not
   launch another server to substitute for Neander preview.
5. Owner actual phone: open the provided HTTPS managed URL in Safari/Chrome, record
   device/OS/browser/version/date, then repeat steps 2–3 using secure role access.
   Capture sign-in, customer inbox, public thread without note, staff inbox/thread
   with note, organization grant/revoke result and unavailable URLs for nonmember/
   second-business roles. Check narrow layout, keyboard/forms, scrolling and sign-out.
   Capture synthetic names only; exclude passwords/tokens/credentials.
6. Test real password recovery only after mail is approved/configured: different
   password, old password rejected, used/expired link rejected and old sessions
   denied. Record Blocked if mail unavailable, not Pass. Approved published URL and
   actual published-device runs are separate later gates. Log every issue/retest
   in the single bug CSV; send evidence through the approved private channel.

## Managed preview handoff

CWD: `/Users/alireza/neander-projects/resolve-neander-worktrees/solace-minted-quiver`.
Managed launch command: `pnpm dev`; expected local URL: `http://127.0.0.1:3000`.
Neander should own startup and supply the real browser URL; set APP_ORIGIN exactly.
No preview/server was launched or managed by this worker. The public sign-in/health
can render without database credentials, but usable tickets/accounts require an
approved Postgres connection, reviewed explicit migrations and existing/bootstrap
accounts. Runtime pins remain Node 24.22.3 / pnpm 11.18.0 / Next 16.4.6; Postgres/pg
are existing runtime dependencies. Recovery adds the already-declared optional
RESEND_API_KEY and EMAIL_FROM. No new runtime service/env var/dependency was added,
so `.neander/compose.yaml` requires no additional change for this patch.

Production launch after the approved build remains
`PORT=8080 HOSTNAME=0.0.0.0 pnpm start`; container launches its standalone
`server.js` on port 8080. Build/test/launch commands above are handoff instructions,
not execution evidence. Next action: declared verification, then parent-managed
preview smoke. Leave the plan in progress; do not commit/push/open PR yet.
