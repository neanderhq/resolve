# Resolve durable acceptance checklist

Source: the complete user-supplied “Pasted text.txt” attached as text in the
2026-11-22 handoff, preserved below. It is available, not a missing dependency.
Earlier checkpoint (2026-11-23): documentation reconciliation at confirmed source
HEAD `ab09b96b88aa431c110df1b7de6ec01334d96204`. Reporting/imports/operations
are implemented and locally retested as recorded below; live-service, authenticated
preview, publication and phone acceptance remain separate gates. Earlier scoped
instructions and evidence are historical. Preserve runtime/setup and all supplied
requirements; this checkpoint changes only the three existing release documents.
Earlier scoped instruction (2026-11-23): finish the saved SLA/automation checkpoint
above `6f92405`, fix the concrete Holidays browser failure without weakening
assertions, review related correctness, and verify locally. No knowledge-base or
satisfaction expansion, runtime reinstall, commit, push or shell-started preview.
Earlier scoped instruction (2026-11-23): diagnose and fix the immediate New Ticket
subject-clearing report at clean PR #3 head `6f92405`; reproduce with production
Chromium and verify immediate typing preserves the subject and creates exactly
one ticket. Keep existing assertions and runtime/setup; no SLA work, commit,
push or shell-started preview. The broader attached requirements remain below.
Earlier scoped instruction: group 1 backend/runtime only on the clean selected
PR #3 branch after `5a1ebddab567c23d12619ccceb7365d1259a26ef`: package and test
the worker, protected incoming/outgoing files and synthetic mail robustness.
No UI/group-2 expansion, commit, push, merge, provisioning or spend. Preserve the
full verbatim scope below; remaining live dependencies do not become passes.
Prior scoped instruction: continue PR #3 on `neander/lifecycle-collaboration-email`
and fix lost-response retry before further email work. Preserve the original
submission key and payload, replay before saving a deleted draft, recover the
redirect once, reject changed-payload key reuse, and retain authorization and
concurrency checks. Add a real Chromium lost-response regression and rerun verify,
isolated phase tests, a fresh production image, entrypoint and full Chromium suite.
The lifecycle/collaboration/outbound queue slice remains stacked above PR #2 at
`15f5b3a`. No commits, pushes, publication, provisioning or real database mutations
are authorized in this action; later publication and CI belong to the parent.
Preserve saved setup, private visibility, existing records and approval gates for
services, spend, expanded access and public release. The plan remains in progress.

Statuses: **Pass** = observed evidence for the named environment and revision;
**Partial** = some source exists, not full acceptance; **Blocked** = named external
dependency; **Not run** = not executed or not yet implemented. Source inspection
is not test evidence. The historical automated permission results below apply only
to the named GitHub revision; historical local reports do not certify changed code
or live environments.

## Release-blocker evidence update — 2026-11-25

Documentation-only reconciliation of supplied current-session observations and
source inspection. This update supersedes older deployment, public-HTTP and
preview observations where they conflict; all earlier passed evidence remains
historical for its named revision and environment. It does not certify a repair,
authenticated acceptance or a final handoff. No suites were rerun.

| Release gate | Current evidence and remaining action |
| --- | --- |
| Published revision and public HTTP | **Partial:** supplied current-session verification identifies live revision `resolve-ymql-00004-lmf`, commit `06bea7e2744f2495e0b5c03832ddcf4d9fe1c106`, environment version **4**, with configured variable names observed. Fresh public requests to https://resolve-ymql.apps.neander.ai/ (`/`), `/api/health` and `/help/resolve` returned **200**. These are HTTP observations, not browser, sign-in, database identity or authenticated workflow success; configuration values are not recorded or revalidated here. |
| R-041 inbound attachment | **Blocked:** user reports an authenticated Gmail message with a valid **44-byte `text/plain`** file reached Resend but entered Resolve triage. Reported download host is `cdn.resend.app` with a provider-prefixed path; the **actual prefix is NOT known**. Source in `lib/mail-inbound.ts` accepts only `inbound-cdn.resend.com` and exact `/{messageId}/attachments/{attachmentId}`; rejected locations set an unsafe-attachment issue, clear files and trigger triage. Existing tests use the old synthetic shape or bypass retrieval. No safe code change or regression/release retest is established. |
| Required provider evidence and repair | **Blocked:** obtain a sanitized actual pathname template **without the signed query**, or approved secret-backed provider diagnostics. No such executor is available in this session. Do not guess the prefix or record signed URLs. Then narrowly repair validation, retain HTTPS/exact host/path checks, redirects disabled, size/type limits and protected access; add focused regression coverage, pass required checks/review, publish through Neander and verify the deployed revision. Retest a fresh email creating **one ticket** and an authorized customer downloading the **original file bytes**. |
| Mail delivery and recurring jobs | **Partial / blocked:** user reports the published plain-text round trip passed with one queued staff reply dispatched manually; preserve that as reported historical evidence only. Automatic delivery remains unverified. No scheduler inspection/configuration tool is available; platform owner must confirm a supported recurring mechanism for the existing outbound worker and automation jobs, permissions and any cost before provisioning. Then prove inbox receipt without manual dispatch and a Gmail reply on the same ticket. |
| Managed preview | **Blocked:** recovery returned exactly **“Preview owner is unavailable. Previous services may survive; automatic replacement is blocked.”** `http://127.0.0.1:3000` serves an unrelated Plate app and is **not a valid Resolve preview**. Platform owner must restore/select the current chat's Resolve preview; coordinator should use its managed-preview tool for a desktop HTTP smoke check and confirm Resolve before authenticated checks. No valid preview URL is available for phone acceptance yet. |
| Workspace and secure QA access | **Unverified / blocked:** user supplied workspace `resolve` and tenant `98e8f350-b670-4e54-9f1b-7749432c46d9`; database identity has not been independently confirmed. No approved QA credentials/inbox access is available. Obtain approved staff/customer QA access privately, including a dedicated recovery account and real received-mail access; do not overwrite accounts or bootstrap. |
| Recovery and role acceptance | **Blocked / not run:** authenticated preview/published desktop and actual Android checks await the correct preview and secure QA access. Verify real recovery mail, a different new password, new sign-in, rejection of the old password and rejection of the used reset link; complete staff/customer ticket, reply, download and cross-role denial checks. No fresh screenshots or authenticated results supplied. |
| Managed backup and restore | **Blocked:** no backup/restore target tools or approved isolated destination is available. Database/platform owner must identify managed backup options and an approved isolated restore destination with email and jobs disabled; disclose any cost before provisioning. Historical isolated local restore passes do not establish managed restore. |

Only `docs/bugs.csv` and this checklist are updated in this action. Existing source,
setup and records are preserved. No commit, push, publication, provisioning, costs,
configuration or data changes occurred. R-041 remains open; final handoff is not
ready. Credentials, signed queries and reset URLs must stay out of Git, logs,
screenshots and handoff evidence.

### Actual Android checklist — owner-run, not yet executed

Use published https://resolve-ymql.apps.neander.ai/ now only with approved QA
access. Repeat on the **verified Resolve preview URL once restored**; do not use
the Plate app at localhost as Resolve evidence. Use separate staff and customer
sessions and dedicated QA records. Record each environment, deployed revision,
Android/browser version and Pass/Fail with redacted screenshots.

1. Sign in as the approved staff account and customer account; confirm the correct
   workspace and usable ticket lists on the actual phone.
2. Create one QA ticket, send staff/customer replies and download its supported
   text attachment as the authorized customer; compare the original file bytes.
   For R-041 acceptance after repair/release, send a fresh authenticated Gmail
   email with the valid 44-byte text attachment and verify exactly one ticket.
3. Confirm the customer cannot open staff-only notes/files or another customer's
   unshared ticket/file through direct links; confirm staff access follows their
   assigned permissions. Keep denied-content details out of screenshots.
4. For a dedicated QA account, request recovery, receive the real email, open its
   link and choose a different password. Verify new sign-in, old-password
   rejection and used-link rejection. Do not capture credentials or reset URLs.
5. Capture redacted ticket/reply/download and denial results separately for
   preview and published; mark unavailable checks Blocked rather than Pass.

## Published live setup checkpoint — 2026-11-24

Latest coordinating-session evidence for the user's live setup request follows.
This supersedes the earlier unpublished/environment-visibility observations below
and in R-007/R-036/R-040, while preserving their history and all verbatim scope.
This documentation-only action does not repeat live checks or change setup.

| Live gate | Result and supplied evidence |
| --- | --- |
| Publication | **Pass:** https://resolve-ymql.apps.neander.ai; deployment `dep_e632d52e4ce9ca810a696082b883ee25` live, revision `resolve-ymql-00002-wtj`, main `06bea7e2744f2495e0b5c03832ddcf4d9fe1c106`, environment verified v2 |
| Public HTTP/browser | **Partial:** urllib observed `/api/health` **200**, `/login` **200**, `/help/resolve` **500**. Browser displays **“We couldn’t load your workspace.”** and asks an administrator to check the connection/migrations. Descriptive evidence only; no screenshot file supplied |
| Database and workspace identity | **Blocked:** health returns a fixed response without querying the database; it proves no database connectivity. No production query, migration, bootstrap or data mutation ran; root cause is **not established**. Missing migrations or an empty database must not be assumed |
| Authenticated accounts/tickets | **Blocked / not run:** sign-in, ticket persistence, workspace name/slug/UUID and account counts remain unverified. The `resolve` URL segment is not workspace identity proof; `RESEND_INBOUND_TENANT_ID` is absent and was not set |
| Recovery/outgoing mail | **Blocked / not run:** real password-reset delivery, different-password reset/sign-in, agent reply receipt in real inboxes and outbound worker checks; no live delivery or worker-running claim |
| Inbound | **Blocked / not run:** left untouched and disabled per client instruction; provider disable state unverified. No receiving test until enabled by the client |

The deployment skill confirms **presence only** of `DATABASE_URL` (Neon),
`APP_ORIGIN`, `EMAIL_FROM`, `RESEND_API_KEY` and inbound address/domain/webhook
settings; values are unverified and the exact configured receiving address is
not readable. The client confirms the existing Resend key supports sending and
receiving; this is not runtime verification. The approved outgoing sender remains
`Resolve <no-reply@apps.neander.ai>`. Production logs report
`runtime_status: scope_unresolved` and an empty runner fallback. Separate
approved-workflow inspection confirms no injected database URL/Neon key or
production mount, and no production-query/one-off tool. These are access limits,
not a diagnosis of the workspace error. R-003 records the current blocker;
R-007 records publication and R-020 retains the live mail gates.

**Exact platform-owner blocker:** grant a secret-backed one-off on the existing
deployment (or supply authorized Neon read-only results) to check connectivity,
schema and role grants, `resolve_migrations` checksum/history for **001–010**,
`businesses.id/name/slug` and account counts. Preserve existing records. If
migrations are missing, review the missing SQL and backup first, then use the
existing `pnpm db:migrate` command only through a **separately approved direct
role**. No bootstrap unless emptiness is proven and the agreed workspace and
first-administrator inputs are securely supplied. Stop at the missing access/admin
step as the user requested. If several workspaces exist and the intended one is
unclear, ask the user which to use; set the inbound tenant ID only from the verified
`businesses.id` UUID after the workspace works and authenticated persistence passes.

Source reply routing is `reply+<48hex opaque token>@<configured domain>`; webhook
is https://resolve-ymql.apps.neander.ai/api/mail/resend with events
`email.received`, `email.delivered`, `email.delivery_delayed`, `email.bounced` and
`email.complained`. Before enabling, verify the provider receiving address,
DNS/MX, signed webhook subscription and disable status with the client. Keep
inbound disabled until the client enables it; only then test an incoming customer
email with a supported attachment creating a ticket and a reply threading to that
same ticket. No inbound setting or provider state was changed here.

The coordinator should use its managed-preview tool for a desktop HTTP smoke check
against the current chat's app; this is a separate check, not performed here.
Visual review and final handoff remain with the user. Earlier local/CI evidence
below retains only its recorded environment/revision scope.

## Outgoing approval and live readiness — 2026-11-23

Current documentation baseline: HEAD `ecf5620b73c72b41bab324c247bb4b19bc8424c8`.
The user authorizes outgoing mail using the existing project `RESEND_API_KEY`
and `EMAIL_FROM="Resolve <no-reply@apps.neander.ai>"`, and confirms the sender
is verified. These are **user-confirmed authorization**, not runtime verification
or applied settings. Sender approval does not approve `apps.neander.ai` for receiving.

The coordinating session's fresh read-only inspection found empty deployment
history and **`No active deployment is selected.`**, no published HTTPS URL,
environment inventory `modules:[]` with no verified configuration, and no editable
fields in the secure configuration panel. `EMAIL_FROM` was not set by this action;
`APP_ORIGIN` is unchanged. Runtime secret presence, the approved database connection
and the existing outbound worker schedule cannot be confirmed. Maintainer approval
and real inbox/test-account access are not established. No publication, live email,
password reset or sign-in with a new password ran; no live evidence was captured.
Historical local/synthetic and revision-specific CI passes below remain valid only
within their recorded scope, and have not been rerun.

Exact outgoing-only blocker (R-039): `scripts/dispatch-mail.mjs` requires
`RESEND_RECEIVING_DOMAIN` and otherwise throws **`Provider and receiving
configuration required.`** The underlying outbox makes Reply-To optional, but the
packaged worker prevents outbound-only ticket delivery without that setting.
Password recovery needs `RESEND_API_KEY`, `EMAIL_FROM` and `APP_ORIGIN`, with no
inbound dependency. Leave inbound untouched for client review; any worker change
requires separate approval and is not implemented here. R-040 records the secure
configuration UI blocker; R-003/R-004/R-007/R-036/R-037 retain live access gates.

The [live access proposal](live-verification-access.md#inbound-proposal-for-client-review--not-configured)
records the proposed receiving address, opaque reply routing, webhook/events,
permissions and plan-dependent costs. Owner/platform must expose the approved
existing environment and secure editing, confirm database and job/run evidence,
and provide the published HTTPS origin after maintainer approval. Then apply the
approved outgoing settings, verify a ticket reply and reset email in a real test
inbox, complete a different-password reset and sign-in, and capture evidence with
reset links and credentials hidden. The coordinator should run the current chat's
managed-preview desktop HTTP smoke check separately; earlier preview passes do
not establish published acceptance. No new service, spend or inbound setup here.

## Final release checkpoint — 2026-11-23

Source HEAD is **ab09b96** (`ab09b96b88aa431c110df1b7de6ec01334d96204`),
confirmed with native Git. The parent reports that exact head pushed to existing
[PR #3](https://github.com/neanderhq/resolve/pull/3), base
`neander/solace-minted-quiver` while PR #2 remains open. The single authenticated
CI inspection this turn found **policy/app/production all success** at
[run 45184570248](https://github.com/neanderhq/resolve/actions/runs/45184570248).
No duplicate PR, refresh, merge or publication. Maintainer approval was not found.

R-034 and R-035 are **Fixed / focused operations retested**. Reports' decorative
`▤` prefix is accounted for within Main navigation and `/reports` is asserted.
Exact combobox role/name selectors handle select options; an exact textbox
role/name handles populated CSV contents. Assertions remain intact. The focused
journey passed Reports/CSV exports, atomic imports and sample downloads,
departing reassignment, ticket/file archive/restore with original status and bytes,
audit and customer/staff/cross-workspace denials. Exact successful command (exit 0):

```sh
NEANDER_TEMPLATE_IMAGE=resolve:reporting-operations-17441d4 pnpm test:production --operations-only
```

Log: `artifacts/reporting-operations-release/operations-textbox-retry.log`.
Earlier failures remain in `fresh-image-operations.log` and
`operations-combobox-retry.log` in that directory, plus the original navigation
failure recorded in R-034. Existing image runs Node 24.22.3; host harness Node
24.4.1 remains supplementary. This documentation action reruns no suites/builds.

Reused operations evidence (local disposable PostgreSQL, not live staging):

- `artifacts/reporting-operations-20261123/operations-phase.log`: **8/8** pass.
  Agent sees 3 tickets/backlog 2; admin 5/backlog 3. Human-response mean is
  90/2 = **45 wall-clock minutes**; agent resolution 120/1 = **120 minutes**,
  admin 360/2 = **180 minutes**. Satisfaction: 3 invitations, 2 answers,
  rating sum 6/2 = **3**, one positive answer (ratings 4–5), one reopen.
  Fresh business-calendar SLA breaches are checked separately from pending targets.
- Same log: **125 inserted / 128 visible tickets**, page size **25**, **6 pages**,
  insertion **18 ms**, pagination **143 ms**; CSV **100 + 28 rows**, **25 ms**;
  **4 concurrent writers**, **1 commit / 3 conflicts**, **19 ms**. These are
  measured small synthetic cases, not production capacity certification.
- `artifacts/reporting-operations-20261123/recovery-retry.log`: local Postgres
  **17.11**, **39 tables / 54 rows**, **111419-byte dump**, protected file
  **52 bytes**, SHA-256 `1b26097b4144ae01430d9f93e301eacc968003812cd826f407f5045f69c8ca15`.
  Conversation/database configuration and restored access denial pass; file is
  byte-identical. Dump/restore **518 ms**, total **3498 ms**. Original failures
  remain in `operations-phase-initial.log` and `recovery.log`. This does not
  verify managed-provider/PITR, offsite retention or external environment secrets.

| Environment / release gate | Result and evidence |
| --- | --- |
| Local SLA/knowledge/operations | Pass within the recorded synthetic scope; reuse the earlier detailed logs below and operations evidence above |
| GitHub CI at pushed head | Pass, parent single authenticated inspection, run 45184570248 |
| Managed preview desktop | Partial: launched in Neander at http://127.0.0.1:3000/; parent fresh `preview_status` HTTP **200 PASS**, visual snapshot **Resolve sign-in PASS**, visible setup warning |
| Preview authenticated sign-in/ticket/Reports | Blocked: `DATABASE_URL` absent in the running preview and no approved role session; public page rendering does not certify account flows |
| Live email attachment round trip / password recovery | Blocked, not run: approved target/access not identified; owner/mail admin supplies controlled inboxes/roles and verifies sender/inbound/webhook settings |
| Live scheduler / managed restore | Blocked, not run: inventories not exposed by available tools; scheduler owner supplies existing jobs/run evidence, database owner supplies approved backup, isolated destination with mail/jobs disabled, restore access and cost approval if applicable |
| Published desktop / actual phone | Not run: no published URL or maintainer approval; actual phone unavailable |

Read-only deployment inspection of active project `proj_57357caf9f38` found empty
history, exact status **`No active deployment is selected.`**, no published
URL/domain, and environment inventory `modules:[]` with no verified/candidate
version. This cannot establish approved secrets' presence elsewhere. Owner/platform
must reconcile the reported existing staging environment with this project or select
the proper existing staging project, then securely connect approved environment
and role accounts. **Do not bootstrap the existing staging database or create a
new service.** Scheduler/restore inventory absence is a tool visibility limitation,
not proof that jobs/backups do not exist. The earlier wallet error recovered this
turn (skills worked); it is not a current blocker. Neander account email is unknown:
request it privately from the account owner, never infer it from a path or Git.

Exact owner phone steps, secure role access, operations samples/rules and live
owner actions are in the current checkpoint of [handover](phase-one-handover.md).
Overall agreed scope remains **Partial**, including broader file formats and any
workspace controls not covered by existing evidence; no all-scope completion claim.

## Completed local knowledge/satisfaction section — 2026-11-23

Section 2 above `5005d01` is **Pass for local synthetic acceptance**. Saved
knowledge/satisfaction source, migration 009, runtime pins and all earlier work
are preserved, uncommitted. No Git/PR/publication or preview lifecycle action was
performed. This does not complete reporting/operations or live release gates.

- Published help filters public/customer/staff audiences by business on search,
  direct URLs and category metadata. Draft/review/archive/history stay out of
  customer/anonymous HTML and RSC. Revoked sessions lose customer-only access.
  Text remains escaped, including literal script markup.
- Staff draft/review and active same-business category/owner validation pass;
  only managers/admins change published/archived articles or restore revisions.
  Concurrent saves/stale restores conflict. Restore creates a new draft with the
  old category/owner/visibility and leaves immutable snapshots intact. An inactive
  historical owner blocks restore atomically, without changing article/history.
- Eligible resolution creates one requester-scoped **portal-only** invitation.
  Same-answer retries replay; altered/concurrent competing answers conflict.
  Repeated resolution/closing adds none; reopening then resolving adds cycle 2
  without changing cycle 1. Inactive requesters and merged secondaries are excluded.
  Staff/shared/foreign customers cannot read or answer it; revoked sessions cannot
  answer. Rating is 1–5, comment optional/max 2,000 characters; no mail is queued.

R-032 preserves the prior relative-303 help-entry fix and unit regression: an
absolute redirect based on the proxy's internal host caused the initial focused
Chromium `net::ERR_ABORTED`. R-033 fixes a new harness-only failure: revision
restore is inside collapsed history, so the browser now expands **Revision 1**
before both restore attempts. Exact stale-conflict, successful-restore, snapshot,
privacy and duplicate assertions remain unchanged. No application change was
needed for R-033. Both now pass focused and full production Chromium.

Observed fresh commands, all final executions exit **0**:

```sh
pnpm verify
node scripts/verify-phase.mjs --knowledge-only
docker build --no-cache -f .neander/Dockerfile -t resolve:knowledge-satisfaction-20261123 .
NEANDER_TEMPLATE_IMAGE=resolve:knowledge-satisfaction-20261123 python3 scripts/test_entrypoint.py
NEANDER_TEMPLATE_IMAGE=resolve:knowledge-satisfaction-20261123 pnpm test:worker
NEANDER_TEMPLATE_IMAGE=resolve:knowledge-satisfaction-20261123 pnpm test:production --knowledge-only
NEANDER_TEMPLATE_IMAGE=resolve:knowledge-satisfaction-20261123 pnpm test:production
```

Verify passes types, lint, **32 Node tests**, **7 policy tests** and build. Fresh
focused Postgres passes **7/7** including the added role, inactive-owner, close,
eligibility, competing-answer and revoked-session edges. The preserved earlier
full phase log passes **34/34**; unchanged core/SLA cases were not rerun here.
This is not a claim of a newly executed 36-case full phase suite. Entrypoint
passes **1/1**; packaged worker passes crash/lease/restart/dedupe, restricted-role,
provider-failure, revoked-recipient and exact protected-file bytes/access checks.
The **full default Chromium suite** passes every prior core/permission/reply-retry,
workspace/collaboration/SLA journey plus knowledge/satisfaction. The earlier full
attempt failed only at the collapsed restore control after the prior journeys
passed; its failure remains recorded, not discarded.

Fresh uncached image: `resolve:knowledge-satisfaction-20261123`,
`sha256:025a8fb18e472eda4cd3ae64094c36c9d3458c48acc954cea9467a153695ce23`.
Direct query confirms non-root `node`, `/app`, Node `v24.22.3`; build uses pnpm
`11.18.0`. No runtime application/worker source changed after this image build;
subsequent edits are host test harness/coverage and documentation. Host checks and
Chromium harness remain supplementary Node `v24.4.1` / pnpm `11.18.0`, not local
pinned-Node acceptance; the known host installation lock was not retried.

Evidence in `artifacts/knowledge-satisfaction-20261123/`: `verify-final.log`,
`knowledge-phase-final.log`, preserved `phase.log`, `image-build.log`,
`entrypoint.log`, `worker.log`, `knowledge-browser-final.log`, `production.log`,
`runtime.log`; failures retained as `knowledge-browser-initial.log` and
`production-initial.log`. These are disposable-Postgres/synthetic-mail local
results, not new CI, live inbox/scheduler, managed preview, published or phone
results. No dependency audit was rerun in this section.

Parent must use Neander's managed preview tool for desktop HTTP/rendered smoke.
Launch cwd `/Users/alireza/neander-projects/resolve-neander-worktrees/solace-minted-quiver`,
command `pnpm dev`, expected URL `http://127.0.0.1:3000`. No preview is running
from this worker. Use the approved database/roles, explicitly apply migration 009
after backup/review, and match APP_ORIGIN. No platform secrets or live mail were
accessed; no provisioned service or published URL is claimed.

## Completed local SLA/merge-draft checkpoint — 2026-11-23

This section supersedes the earlier local-checkpoint limitations below, not the
remaining live, managed-preview, publication or actual-phone gates. All preserved
SLA/automation source, additive migrations 007/008, runtime packaging and setup
were subsequently preserved in `5005d01`. This worker makes no Git/PR/publication changes.

R-030 is **Fixed / full local Chromium retested**. Persisted private-note checks
use `article.message`, still requiring exactly one matching message. The second
text match was the administrator's saved **personal canned reply** editor, not a
restored sent draft. The baseline full run also verified the diagnostic's exact
paragraph-plus-canned-textarea matches. The redundant whole-page match-count
diagnostic is removed; the exact saved canned text, empty real composers,
attachment bytes/access, customer exclusions, read-only secondary and duplicate
checks remain. No privacy assertion was relaxed.

R-031's suspected sent-draft resurrection is **Not reproduced / regression
verified**. `app/ticket-composer.tsx` already removes its actor/ticket/kind
sessionStorage entry before confirmed-send navigation, and the server deletes
the matching account draft. No application cleanup change was justified.
Chromium requires both public and private composers/mentions, account draft rows
and tab recovery entries to be empty immediately after success and after
away/back navigation and reload, with exactly one persisted message. The database
regression now independently checks both kinds after further reads, fresh sign-in
and exact submission replay, with one message/submission/notification.

Recovery safeguards remain intact: a lost committed note response retains its
original payload/key; an unsent edit survives reload and is blocked from becoming
a different send. Explicitly restoring the original then retrying through an
expired session and re-login replays that same payload/key without another draft
save or duplicate message. The in-flight editor is asserted disabled. Existing
public-reply retry assertions still require one recovered document GET/200, one
message/submission and one queued item per authorized To/CC recipient, and reject
changed-payload key reuse. R-028's saved assignment-wait correction also passes
in the full suite: action response, navigation, UI and database values are checked
instead of generic network-idle timing.

Observed commands, all exit **0**, on this preserved checkpoint plus regressions:

```sh
pnpm verify
pnpm test:phase
docker build -f .neander/Dockerfile -t resolve:sla-checkpoint-20261123 .
NEANDER_TEMPLATE_IMAGE=resolve:sla-checkpoint-20261123 python3 scripts/test_entrypoint.py
NEANDER_TEMPLATE_IMAGE=resolve:sla-checkpoint-20261123 pnpm test:worker
NEANDER_TEMPLATE_IMAGE=resolve:sla-checkpoint-20261123 pnpm test:production
```

- Verify: types, lint, **29 Node tests**, **7 policy tests**, production build.
- Phase: **29/29** isolated PostgreSQL cases, including all **6 SLA/automation**
  cases, original mail/permission/retry coverage and both sent-draft regressions.
- Fresh image: `sha256:30e5cd7e229b73a3c1f4aa969e4f55964f1edf7b06593d3123a353aae36a2c1c`;
  direct runtime query returns Node `v24.22.3`; image build uses pnpm `11.18.0`.
- Entrypoint: **1/1**. Packaged worker: confirmation/least-privilege, crash/lease/
  restart/duplicate jobs, immutable retry payload/key, provider-failure exit,
  revoked-recipient suppression and protected-file HTTP bytes/privacy pass.
- **Full default production Chromium**, without a focused-suite flag: all prior
  creation, assignment, permissions, public retry, workspace, collaboration,
  SLA/automation, isolation, restart and responsive journeys pass.

Exact logs: `artifacts/sla-checkpoint-20261123/{verify,phase,image-build,entrypoint,worker,production}.log`.
The earlier full baseline command using `resolve:sla-ui-check` also exited 0;
`baseline-production.log` records it. These are local disposable-database and
synthetic-provider results, not CI or live-service results. Host harness/checks
use supplementary Node `24.4.1` / pnpm `11.18.0`; pinned application/worker image
uses Node `24.22.3`. The locked host pin was not reinstalled.

Parent: use Neander's managed preview tool for the current chat app's desktop
HTTP/rendered smoke. Launch `pnpm dev` from
`/Users/alireza/neander-projects/resolve-neander-worktrees/solace-minted-quiver`;
expected local URL `http://127.0.0.1:3000`. No preview server was started here.
Parent must check managed database/role access and exact APP_ORIGIN against the
approved configuration the user reports already available in Neander; this
worker did not inspect platform secrets and does not infer missing credentials.
Live inbox/scheduler, approved publication and actual-phone checks remain
separate, unverified gates. Later product sections remain with the parent.

## Earlier saved SLA/automation checkpoint — 2026-11-23

R-029 is **Fixed / locally retested for the production browser harness**.
The persisted Holidays textarea contains `2099-12-25` as child text. Playwright's
exact `getByLabel` lookup includes that text and therefore finds no match after
reopening an existing policy. A minimal Chromium reproduction confirmed zero
exact-label matches while the accessibility tree retained the correct textbox
name. `inputValue()` supports textareas; it was not the cause. Both holiday
lookups now use the exact accessible textbox role/name. The unchanged assertion
still requires the persisted date to equal `2099-12-25`; no waits or retries were
added and no product control was changed.

Observed on the saved uncommitted checkpoint:

- Focused production Chromium: immediate creation and the complete SLA journey
  pass, including policy validation/editing, tier/group matching, packaged active-agent
  routing/escalation/reminders, privacy, human replies, pause/resume/reopen,
  preserved breaches, authorization and responsive policy UI.
- `pnpm verify`: types, lint, 29 Node tests, 7 policy tests and production build pass.
- `pnpm test:sla`: 6 isolated Postgres cases pass; `pnpm test:phase`: all 29 cases
  pass, including SLA migrations, concurrent automation and inbound-mail safety.
- Fresh `docker build -f .neander/Dockerfile -t resolve:sla-ui-check .` passes;
  image `sha256:e1886a5448709b727f36a8ec353abe058fbc5f7f6b49a52248f347a03195820d`
  reports Node `v24.22.3`. The exact focused command
  `NEANDER_TEMPLATE_IMAGE=resolve:sla-ui-check pnpm test:production --sla-only`
  passes again against this image. The same image passes `scripts/test_entrypoint.py`
  and `pnpm test:worker`, including crash/restart, duplicate-job, revoked-recipient
  and protected-file checks. The full default Chromium journey was not rerun here.

Host checks use supplementary Node `24.4.1` / pnpm `11.18.0`; the application
image uses pinned Node `24.22.3`. No host runtime installation was attempted.
No live scheduler, customer reminder email, managed preview, actual phone or
live email acceptance is claimed. The parent must run the managed-preview desktop
HTTP/rendered smoke check. Knowledge base and satisfaction remain deferred.

## Immediate New Ticket regression — 2026-11-23

R-027 is **Fixed / locally retested for the production browser harness**.
The unchanged `6f92405` application image reproduced the original timeout at
`scripts/verify-production.mjs:72`, with no create POST. Instrumented Chromium
identified the actual filled element as `name="search"`, label
`Search subject or ticket number`, at pathname `/`, with value
`Synthetic browser request`. The next navigation committed `/tickets/new`, where
the real Subject was empty. Native required-field validation prevented submission.
This was a substring-locator/navigation race, not an observed Subject reset or
hydration failure. The installed Next guide confirms that subsequent navigations
render Client Components from the RSC payload; the previous page can still be
present when the click completes. No application form or runtime change was needed.

The regression now targets the exact accessible textbox name `Subject` immediately
after clicking New Ticket, without a navigation wait, sleep or retyping. It checks
the input's actual `name`, the value immediately after typing and after filling
the body, exactly one create POST with the original subject, a database ticket
count increase of exactly one, and the created ticket's exact subject/requester
and rendered heading. All 29 pre-existing production assertion lines remain.
`--ticket-creation-only` runs this focused slice; the default still runs all the
existing journeys/assertions. The fixture text and body are unchanged.

Observed checks on this scoped change:

- `pnpm verify`: passed types, lint, 18 Node tests, 7 policy tests and build.
- `docker build -f .neander/Dockerfile -t resolve:ticket-creation-check .`:
  passed; image `sha256:eb36e463194d4c47f69d49d457e87dd638cd93f8bc7835f5d586fa78948a305f`.
- `NEANDER_TEMPLATE_IMAGE=resolve:ticket-creation-check pnpm test:production --ticket-creation-only`:
  passed in real Chromium with disposable Postgres; one POST and one saved ticket.
- `NEANDER_TEMPLATE_IMAGE=resolve:ticket-creation-check python3 scripts/test_entrypoint.py`:
  passed; direct image runtime query returned Node `v24.22.3`.
- The broader run using `resolve:codex-review-6f92405` passed ticket creation,
  then failed at the unchanged `waitForLoadState('networkidle')` after Save details
  (line 102 before the focused-mode wrapper). This is R-028, not a full-suite pass;
  no assignment-wait assertion or application behavior was changed in this scope.

Host checks/Chromium harness used Node `24.4.1` and pnpm `11.18.0`; this remains
supplementary host evidence, not local pinned-Node acceptance. The fresh application
image builds/runs pinned Node `24.22.3` with pnpm `11.18.0`. The known local pin
installation lock was not retried. No setup/pin/lockfile/migration was changed.

No shell-started preview, SLA work, commit, push, new CI result, live database,
published-app or actual-phone check. Parent must use its managed preview tool for
the current chat app's desktop HTTP/rendered smoke. Managed development launch:
`pnpm dev`, cwd
`/Users/alireza/neander-projects/resolve-neander-worktrees/solace-minted-quiver`,
expected URL `http://127.0.0.1:3000` (not started or verified here).

## Corrective review checkpoint — 2026-11-22

R-015 (uppercase own UUID), R-016 (user/session lock ordering), and R-017
(overlapping-email browser assertion) are corrected in source with regressions
and now **Pass for the automated GitHub environment** at the revision recorded
below. This supersedes their earlier pending-retest status. The browser assertions
retain overlapping fixture emails and reject both forbidden UUID and exact email
in rendered records, full DOM, HTTP HTML/inline RSC and standalone RSC payloads.
Failure evidence is role/URL/status metadata and masked screenshots, never raw
payloads, session tokens or credentials. The concurrency regression uses an
observed database-lock barrier around a real reset and authenticated read and
requires completion plus session revocation; it is covered by the successful CI
phase suite, not a new local run by this worker.

Pre-correction evidence in
`artifacts/permissions-verification-20261122T170502Z/verification-notes.json`
reports verify and 16 integration cases exiting 0 under wrong local Node 24.4.1;
the pinned 24.22.3 image build/entrypoint exited 0, but Chromium exited 1 at the
email substring assertion before later grant/revocation coverage. This is not
current passing evidence. The successful pinned-runtime GitHub run below
supersedes the pending automated retest gate, not the local runtime problem.
No suites, runtime repair, preview lifecycle or real database change in this
documentation action.
Parent must separately use Neander's managed preview tool for the current chat
app's desktop HTTP/rendered smoke (`managed-preview`). Approved publication and
actual-phone acceptance remain separate and unverified; plan stays in progress.

## PR #2 dropdown correction — 2026-11-22

R-018 records the verified Chromium timeout at the `Grant organization` dropdown,
separate from the earlier email-substring failure. The locator now uses
`getByRole('combobox', { name: 'Grant organization', exact: true })` instead of
`getByLabel`; all grant and revocation assertions remain intact. The user reports
that the full production browser suite passed locally with this one-line change
in a temporary copy. That is user-reported evidence, not a pass observed in this
checkout or by this worker; no temporary-copy command log or test count was
supplied. The coordinating workflow subsequently supplied observed GitHub success
on corrected PR #2 SHA `5aebdfa57f58099659b93293cfe173efbcad58c5`:

- Run: https://github.com/neanderhq/resolve/actions/runs/45050695773
- `policy` job `137294938538`: completed, success.
- `app` job `137294938537`: completed, success; `pnpm verify`, `pnpm test:phase`
  and production-dependency audit.
- `production` job `137294938341`: completed, success; fresh container build,
  entrypoint checks and full production Chromium suite, including the corrected
  dropdown and retained grant/revocation assertions.

R-018 is **Fixed / retested** for this automated environment. R-015/R-016 are
retested through verify/phase and R-017 through privacy regressions and full
Chromium coverage. These are supplied CI observations, not new local executions
or independent GitHub inspection by this worker. No test counts are inferred.
Automated permission acceptance does not certify files, participant changes,
email, live services or the remaining full product scope. PR #2 remains for
maintainer review; this documentation action does not publish or merge it.

The local pinned-runtime repair was attempted twice and is blocked by a GPG
keybox lock; do not repeat installation/repair. Host Node 24.4.1 with pnpm 11.18.0
is supplementary evidence only, not pinned Node 24.22.3 acceptance. Managed
preview desktop checks remain for the parent's managed preview tool; published
app and actual-phone checks remain separate acceptance gates.

## Current inventory

### Group 1 packaged worker and protected mail files — 2026-11-22

R-025/R-026: the production image omitted `scripts/dispatch-mail.mjs`, and public
files were stored/downloadable but not linked in outgoing mail. The image now
packages the one-off worker with its existing runtime dependencies. Exact command
in `/app`: `node scripts/dispatch-mail.mjs --confirm-dispatch`. The worker uses
the fixed HTTPS provider API with redirects refused, logs only batch counts/states
and exits nonzero on a failed provider attempt. No public dispatch endpoint or
scheduler provisioning is added. README and live-verification-access.md document
the owner-approved image/job setup, separate invocation/runtime identities,
dedicated database grants, five secret settings, once-per-minute initial schedule,
five-minute job deadline, backlog monitoring and safe operator recovery.

Outgoing mail uses **authenticated links, not MIME attachments or bearer URLs**.
Public files present on that message at first claim get individual links; every
new payload also links to the signed-in conversation for later uploads. Snapshot
text, sender, recipient, links and delivery key remain immutable after a failure
or process crash. Existing payloads without links are not retroactively changed.
Private note/file names, IDs and contents remain absent from customer HTML/data
and email. Downloads recheck current session/business/ticket/message access.
Authorized inbound files create or thread to the correct public ticket message;
unknown/unsafe senders' attachments are not imported and require provider review.
Only bounded validated plain UTF-8 `.txt` files are supported (256 KiB each;
five/message; 100/ticket). No migration or customer UI change was needed.

**Observed local automated passes for this uncommitted group-1 checkpoint:**

- `pnpm verify`: types, lint, 14 Node tests, 7 policy tests and production build.
- `pnpm test:phase`: 19/19 isolated real-Postgres tests. Retained Cedar/Harbor
  route denial, signature/replay/loop/spoof/revocation and lost-draft replay cases;
  extended authorized inbound thread/new-ticket attachment bytes, no unknown-sender
  ticket/user/file creation, public-only outbound links, delayed/bounced/reordered
  events (including events before acceptance), and no terminal-state resend.
- `docker build -f .neander/Dockerfile -t resolve:mail-worker-check .`: fresh
  image `sha256:cc9083bf14612ae3b03ccd1446a5c14817ab8dee3146c5c7830e89da6f84e1b4`.
  Image query confirmed Node 24.22.3, non-root user, packaged worker and resolvable
  `pg`; test preload/harness are absent from the runtime image.
- `NEANDER_TEMPLATE_IMAGE=resolve:mail-worker-check python3 scripts/test_entrypoint.py`:
  passed. `NEANDER_TEMPLATE_IMAGE=resolve:mail-worker-check pnpm test:production`:
  full Chromium passed, including the unchanged lost-response regression, original
  payload/key replay, exactly one recovered document GET/200, one message/submission
  and one outbox item per authorized To/CC recipient, plus changed-body rejection.
- `NEANDER_TEMPLATE_IMAGE=resolve:mail-worker-check pnpm test:worker`: passed.
  The real packaged process ran as a dedicated restricted mail database role;
  SIGKILL after a committed lease and synthetic provider acceptance left a durable
  claim. An active lease prevented retry; controlled SQL lease expiry in the test
  then allowed fresh duplicate processes to replay byte-identical payload/key
  without a second synthetic provider delivery. Later public uploads/subject changes
  did not alter the payload. Missing confirmation and provider failure exited 1.
  Revoked CC before retry and deactivated requester before send were suppressed.
  Real built-image HTTP checks verified exact public bytes, anonymous 401,
  cross-business/private-file 404, staff private download, private/no-store headers,
  no private file data in customer HTML, and revoked-download 404.

Host harness/check runtime is Node 24.4.1 / pnpm 11.18.0 (not the local Node pin);
the fresh application and worker execute pinned Node 24.22.3 and build with pnpm
11.18.0. Production CI now includes the packaged-worker regression, but **no new
CI result for these uncommitted changes** is claimed. No application source changed
after the fresh image build; later edits are test harnesses and documentation.

Residual group-1 acceptance: owner must approve/configure Neander's supported job
mechanism/identity/settings and staging database roles, verified sender, receiving
address/domain, webhook registration/secret and secure real inbox/role access.
Live incoming file → ticket → agent reply received by customer → customer threaded reply and
different-password recovery/session revocation remain **Blocked / not run**.
Provider acceptance or a synthetic stub is not inbox delivery. Actual scheduler
operation, backup/byte-identical restoration, retention, broader file formats and
malware/quarantine remain unverified or separate work. One inbound business is
configured per deployment; unknown-sender files stay with provider for review.
Revocation cannot recall delivered text/downloaded bytes. The server worker is
trusted across businesses in its database, not a tenant-isolated SQL role.
No live credentials/services, managed preview, published app or physical phone were
used. This checkpoint stops before group 2; existing reload-after-ambiguous-send
and draft-save-response-loss limitations remain. PRs still require maintainer review.

### PR #3 Harbor mail fixture correction — 2026-11-22

R-024: observed failed GitHub Actions run `45057358252` at `b40b61a`
reported 19 tests / 18 pass; the mail case threw `TypeError` reading `foreign.id`
because no Harbor ticket had been created. The test now explicitly creates a
synthetic Harbor ticket through the authorized `mutate` helper using
`sessions.otherAdmin` and `fixture.users.otherCustomer`, then uses its returned
ID for the foreign reply route. The cross-business `rejected-route` assertion
and lost-response Chromium regression are unchanged.

The user reports all 19 tests passed with this fixture in a temporary copy;
that is attributed user evidence, not an independent retest of this checkout.
Independent local `pnpm test:phase` retest passed all 19 tests with zero failures
in disposable Docker Postgres. `pnpm verify` also passed types, lint, 14 Node
tests, 7 policy tests and the production build. These checks used host Node
24.4.1 / pnpm 11.18.0, not pinned Node 24.22.3 (not installed locally).
At that checkpoint independent pinned-runtime/CI retest remained pending and the
branch was `b40b61a` plus the uncommitted fixture correction. The coordinating
workflow subsequently supplied observed green PR #3 fixture CI at full SHA
`5a1ebddab567c23d12619ccceb7365d1259a26ef`, run `45058586716`:
`policy` job `137319219282`, `app` job `137319219138`, and `production` job
`137319219334` all completed successfully. R-024 is **Fixed / CI retested for that
fixture revision**. These are supplied CI observations, not an independent GitHub
query in this worker, and do not certify the later uncommitted group-1 changes.
The failed run and attributed temporary-copy pass above remain historical evidence.

### PR #3 lost-response retry correction — 2026-11-22

R-022: the composer previously saved its draft before every send attempt. A reply
committed with a lost browser response deletes that draft; retrying its old draft
version then failed before the server could replay the successful submission.
The composer now retains the original send payload/key in the current tab and
replays it before any draft save. It blocks changed text and draft saves while
that send is unresolved, retains edited text in the tab, and guards navigation
against double submission. Known authorization/conflict errors remain visible;
server authorization, version checks and changed-payload key rejection are intact.

The full production suite now includes `scripts/reply-retry-browser.mjs`: begin
with a version-2 saved draft, let the reply response finish on the server, verify
commit/deleted draft, abort only the browser response, then retry through the UI.
It checks byte-identical original payload/key, no intervening draft save, one
recovered redirect, one message/submission and one queued row for each authorized
To/CC recipient. Changed UI text stays unsent; changed-payload API key reuse must
return 409. Isolated phase coverage also exercises replay after draft deletion.

**Pass for this local automated correction:** `pnpm verify` passed types, lint,
10 Node tests, 7 policy tests and the production build; `pnpm test:phase` passed
18 tests in disposable Postgres, including deleted-draft replay and the unchanged
authorization/concurrency matrix. A fresh application image passed the entrypoint
test and full production Chromium suite, including the real response-abort
regression and all existing grant/revocation/privacy assertions.

Host-driven checks and the Chromium harness used Node 24.4.1 / pnpm 11.18.0,
not the local Node pin. The application image uses Node 24.22.3 (independently
queried) and builds with pnpm 11.18.0. Tested image:
`sha256:3d16212395424d25ea58129efd682a882ef9fd44ee578b04a58cc3f569326b25`.
The first full Chromium attempt passed the new retry regression but failed an
existing colleague zero-queue-count assertion because the new regression had
already added an explicitly shared ticket. Moving the regression after the
existing permission matrix fixed test-data interference without weakening any
assertion; the full rerun passed. No application source changed after the image
build; only host-side test order and evidence text changed.

Successful commands for this correction:

```sh
pnpm verify
pnpm test:phase
docker build -f .neander/Dockerfile -t resolve:reply-retry-check .
NEANDER_TEMPLATE_IMAGE=resolve:reply-retry-check python3 scripts/test_entrypoint.py
NEANDER_TEMPLATE_IMAGE=resolve:reply-retry-check pnpm test:production
docker run --rm resolve:reply-retry-check node --version
```

Retry memory remains current-tab only: reloading or closing after an ambiguous
send loses that in-memory recovery state. Lost responses to draft saves themselves
remain a separate limitation. No live-mail, managed preview, published-app,
actual-phone or new GitHub CI result is claimed. No commit or push was made.

### PR #3 navigation assertion CI correction — 2026-11-22

R-023 records a later CI failure at head `935f729`, GitHub Actions run
`45055265281`: production failed in `scripts/reply-retry-browser.mjs:74`
with `2 !== 1`. This supersedes the original local pass as evidence for the
old navigation assertion; it does not establish that the application sent twice.

Reproduced against the unchanged `resolve:reply-retry-check` image. A diagnostic
Chromium DevTools Protocol trace, after allowing the recovered page to settle,
showed exactly one `Page.frameNavigated` document event followed by one
`Page.navigatedWithinDocument` event with `navigationType: historyApi`, both for
the same ticket URL. The old Playwright `framenavigated` counter counted both
and failed `2 !== 1`. An earlier diagnostic run saw only one event before its
assertion, demonstrating why the old result depended on hydration timing.
The installed Next app router uses `history.replaceState` when committing its
canonical URL; this is consistent with the observed same-document history event,
not evidence of a second document redirect.

The harness now records every main-frame document navigation request, without
filtering out unexpected destinations. Before recovery there must be none; after
recovery and page settling there must be exactly one GET to the recovered ticket,
with a 200 document response. Same-document history events cannot inflate this
count. The version-2 saved draft, committed-response abort, byte-identical original
payload/key replay, no intervening draft save, changed-text UI block, API 409,
one message/submission and one queued outbox row per authorized To/CC recipient
assertions all remain intact. Application code and the image were not changed.

**Pass for this local harness correction:** `pnpm verify` passed types, lint,
10 Node tests, 7 policy tests and the host production build.
`NEANDER_TEMPLATE_IMAGE=resolve:reply-retry-check pnpm test:production` passed
the focused retry regression within the full built-container Chromium suite,
including the existing permission/privacy/revocation checks. The image was reused,
not rebuilt: `sha256:3d16212395424d25ea58129efd682a882ef9fd44ee578b04a58cc3f569326b25`.
Host Node remains 24.4.1 / pnpm 11.18.0; application image Node remains 24.22.3.
Phase tests and entrypoint checks were not rerun for this harness/docs-only change;
their earlier evidence above remains historical. The known remote failure is
recorded, not presented as a new CI pass. No commit or push was made. Managed
preview, live email, published-app and actual-phone acceptance remain separate.

### Follow-on slice evidence and remaining gates — 2026-11-22

Local `pnpm test:phase` passed 18 tests in disposable Postgres, including the
existing permission matrix and the new lifecycle/draft/concurrency/CC/outbox
regression. `pnpm verify` passed types, lint, 10 Node tests, 7 policy tests and the
production build. Host Node is 24.4.1 with pnpm 11.18.0, not pinned Node 24.22.3;
these host results are supplementary. All 10 Node tests also passed in a read-only
Node 24.22.3 container. A fresh application image built with pinned Node 24.22.3
and pnpm 11.18.0 passed entrypoint checks and the full production Chromium suite,
including saved-draft reload and retained grant/revocation/privacy coverage.
Final image: `sha256:c97c5d2766a35ee242f9866f0b0353c53a5a896954174d3d249f9dc22ce8bb80`.
The earlier PR #2 GitHub result does not certify this follow-on source. No new CI
result is claimed. Initial harness fixture/count/selector/wait failures were
corrected and rerun successfully; see R-021, not an outstanding Chromium failure.

Commands actually run successfully on the final application source:

```sh
pnpm test:phase
pnpm verify
docker run --rm --mount "type=bind,source=$PWD,target=/workspace,readonly" --workdir /workspace node:24.22.3-bookworm-slim node --test tests/*.test.mjs
docker build -f .neander/Dockerfile -t resolve:lifecycle-check .
NEANDER_TEMPLATE_IMAGE=resolve:lifecycle-check python3 scripts/test_entrypoint.py
NEANDER_TEMPLATE_IMAGE=resolve:lifecycle-check pnpm test:production
git diff --check
```

Production evidence is a disposable-container check, not managed preview or a
published app. Chromium viewport checks are not actual-phone acceptance. Later
edits to this evidence text do not change the tested application source.

Migration 003 is explicit/additive, with original migration files unchanged.
Queue counts include New/Open/Pending customer as active and Resolved/Closed as
completed. Close is manual after a configurable resolution delay; reopen rules
and requester-only late follow-ups are server-enforced. Saved account-scoped
drafts and actor/version checks prevent cross-account submission, stale overwrite
and duplicate reply/note submission. To remains the active requester; admin-only
CC requires an existing explicit person grant. A separately revoked grant or CC
is rechecked before dispatch. Private notes/drafts do not enter the mail queue or
another account's customer data.

The outbound queue is transactional and offline-testable, **not connected to a
live provider or scheduler**. Provider acceptance is not inbox receipt. Inbound
opaque reply routing, authenticated sender processing, unknown-sender triage,
signed replay-protected callbacks and attachments remain unimplemented. Offline
submission dedupe is not evidence of inbound callback replay protection.
See [live-verification access](live-verification-access.md) and the
[handover addendum](phase-one-handover.md). Managed preview, publication, actual
phone, live inbox delivery and the remainder of the full product remain separate
gates. Do not mark the overall Plan or email acceptance complete.

| ID | Acceptance requirement | Status | Evidence / remaining gate |
| --- | --- | --- | --- |
| P1 | Neander build/test/hosting/database; one brand/business; teams fewer than 500; no 500-ticket/customer cap | Partial | Next/Postgres/Neander recipes preserved; production platform and load not verified; latest-200 queue is not a storage cap |
| P2 | Resolve UI, titles, mail sender/templates, reports/exports/handover | Partial | Resolve UI/title/mail branding plus reports/exports exist; live verified sender and full platform acceptance remain. |
| P3 | Authentication, password recovery, sessions | Partial | Existing server implementation; recovery transport simulation is historical, real inbox blocked |
| P4 | Surface email/scheduler/storage/licensing/access/cost before action; no paid plan/custom domain required | Partial | Exact owners/dependencies in handover; no provisioning/spend this action; final license/platform review pending |
| A1 | Real admin/manager/agent/customer, groups, contacts, organizations, validated CSV import | Partial | Real roles/directory and admin-only validated organization/contact/staff CSV imports with samples implemented; local 8/8 operations and focused browser pass; approved live accounts remain blocked. |
| A2 | Backend identity/business/group/record/participant/file permissions; no domain grants | Partial | Backend ticket/group/participant/protected-text-file rules exist with local and recorded CI evidence; broader file formats and managed/live acceptance remain. |
| A3 | Own tickets, explicit person sharing and explicit organization-ticket grants only | Pass | Automated GitHub environment only: run 45050695773 at 5aebdfa57f58099659b93293cfe173efbcad58c5; app phase and full production Chromium cover explicit grants versus membership alone; no preview/live acceptance |
| A4 | Immediate grants/membership revocation; preserve users/history; revoke sessions | Pass | Automated GitHub environment only: same revision/run; phase and full Chromium grant/revocation coverage plus reset/read overlap regression; no live-account or operational recovery certification |
| C1 | Permission-aware help search, forms, attachments, list/detail/replies/status/reopen | Partial | Current local full Chromium covers permission-aware help/search and core portal; protected bounded text files pass worker/core checks; broader file formats and managed/live acceptance remain |
| C2 | Unknown-sender mail triage without access to old tickets; phone/walk-up intake | Partial | Unknown/unsafe sender triage without account creation or old-ticket grants is synthetic-tested; staff phone/walk-up intake implemented in app/tickets/new/page.tsx and lib/resolve.ts; live mail blocked. |
| W1 | Queues/priority/assignment/category/product/tags/filters/sort/saved views/pagination/authorized bulk | Partial | Queues, classification/product/tags, filters/sorting, private saved views, pagination and authorized bulk source exist in app/page.tsx and lib/resolve.ts; prior workspace/full Chromium evidence retained, operations pagination measured above; managed/live acceptance remains. |
| W2 | New/Open/Pending customer/Resolved/Closed; resolution details/windows; late-reply follow-ups | Partial | Five states, resolution details, configured manual close/reopen windows and requester-only unshared late follow-ups implemented and locally tested; ticket/operation audit exists; no automatic closure promised, live scheduler/preview acceptance remains. |
| K1 | Public replies/private notes/files/mentions/canned replies/drafts/presence | Partial | Local phase/full Chromium cover public replies, private notes, mentions, personal canned replies, drafts, presence and protected bounded text files; general file formats and managed/live acceptance remain |
| K2 | Review To/CC; authorized participant changes; no private payload/email/search/notification/export leakage | Partial | Authorized To/CC and revoked-recipient checks, protected links, private exclusion and scoped spreadsheet-safe exports pass locally; live inbox delivery remains blocked. |
| K3 | Concurrent edits/sends; failure/session-expiry draft retention; duplicate-send prevention | Partial | Current local phase/full Chromium pass lost save/send response, reload and session-expiry recovery with original keys, retained unsent edits, confirmed public/private draft clearing and one persisted message; worker crash/restart/replay passes; live-provider ambiguity remains unverified |
| D1 | Compatible same-requester merge preserving messages/files/visibility/IDs/history/old-thread routing; secondary read-only | Pass | Current local phase/full Chromium preserve private merge history/files and old-thread routing, reject secondary writes and require one persisted note; managed/live acceptance separate |
| D2 | Reject cross-business/different-requester/incompatible-access merge; related links grant nothing | Pass | Current local phase tests cover business/requester/group/organization/grant/CC incompatibilities; full Chromium keeps read-only and customer/file exclusions; no preview/live certification |
| E1 | Real incoming mail+attachment creates ticket; agent reply in inbox; customer reply threads back; real recovery mail | Blocked | Packaged worker/inbound/text-file links synthetic-tested; exact owner/provider/staging/inbox dependencies in live-verification-access.md remain; no live email/recovery round trip |
| E2 | Metadata/opaque routing plus authorized sender; authenticated callbacks | Partial | Fixed provider retrieval and signature/replay verification; tenant/recipient-bound opaque routes with authenticated active requester/CC and protected inbound files tested in real Postgres; live provider setup unverified |
| E3 | Unknown senders/spoof/replay/duplicates/delay/loops/auto-replies/bounces/retry failures | Partial | Synthetic isolated triage/no identity or attachment import; spoof/replay/loop/cross-business denial; delayed/bounced/reordered events and packaged crash/restart/duplicate/revocation cases pass; live robustness and actual scheduler pending |
| E4 | Visible delivery errors; acceptance distinct from actual receipt; exact owner setup; secrets server-side | Partial | Staff-only safe queue/error summaries distinguish acceptance/receipt; delayed events surface without resend; exact packaged command and least-privilege scheduler/settings contract documented; live provider/operational setup not provisioned |
| S1 | First human response/resolution by priority/tier/group; hours/holidays/time zones/pauses/escalations | Partial | Current local unit, 6 SLA/automation Postgres cases and full production Chromium pass; managed preview/live acceptance remains |
| S2 | Preserve elapsed clocks/breaches across reassignment/priority/reopen; exclude auto-receipts/private notes | Pass | Current local calendar/clock, Postgres replay/restart and full production Chromium cases pass; not live acceptance |
| S3 | Routing/active-agent round robin/follow-ups/closure reminders; stale/duplicate jobs and loop prevention | Partial | Packaged local worker and concurrent/replayed Postgres cases pass; reminders are staff-only notices, not customer mail; approved live scheduler remains blocked |
| B1 | Public/customer/staff articles; categories/owners; draft/review/publish/archive/revision restore | Pass | Local synthetic only: final 7-case Postgres and focused/full production Chromium pass audience/business HTML/RSC/category filtering, role/owner validation, immutable restore and conflicts; managed/live gates separate |
| B2 | One scoped satisfaction invitation per eligible cycle; one rating/optional comment/replay protection | Pass | Local synthetic portal-only delivery: requester-only access, 1–5 rating/optional comment, exact/competing replay, eligibility and close/reopen two-cycle history pass Postgres and full Chromium; no invitation email claimed |
| O1 | Backlog/aging/workload/response-resolution/SLA/reopens/satisfaction reports; counts and denominators reconciled | Pass | Local synthetic 8/8 operations reconcile backlog/aging/workload, wall-clock response/resolution denominators, SLA, reopens and all-cycle satisfaction; current CI success recorded above; live Reports blocked. |
| O2 | Authorized spreadsheet-safe CSV exports and audit history | Pass | Local operations integration and focused Chromium pass scoped spreadsheet-safe CSV exports, revocation and immutable administrator audit; no live acceptance. |
| O3 | Departing-agent reassignment/admin recovery; archive/restore tickets/articles/files | Pass | Local operations plus prior knowledge evidence pass departing reassignment/session revocation, simulated existing-admin recovery and ticket/article/file restore with preserved history/status/bytes; live recovery mail remains blocked. |
| O4 | Backup/recovery of conversations/files/configuration | Partial | Local isolated Postgres dump/restore passes 39 tables/54 rows, conversation/configuration/access denial and identical 52-byte file; managed restore target/access/approval blocked. |
| O5 | Server validation/safe uploads/content/atomic writes/conflict-retry handling | Partial | Text-only file validation/immutable upload keys/protected downloads and atomic version/retry handling synthetic-tested; general file formats/malware and live/restore acceptance pending |
| T1 | Synthetic real staff/customer accounts, separate organizations, second support business | Pass | Automated GitHub environment only: same revision/run; isolated Cedar/Harbor and Atlas/Beacon accounts with inside/outside manager and agent fixtures; no live role-account or device certification |
| T2 | Portal/live email/participant/merge journeys | Partial | Local portal/participant/merge journeys pass in prior evidence; real email attachment round trip blocked on identified target and approved access. |
| T3 | Unauthorized notes/files/history/search/exports via UI/URLs/APIs | Partial | Local permission/knowledge/operations cases cover private notes/files/history/search and scoped exports across roles/businesses; broader formats and managed/live checks remain. |
| T4 | Revoked sessions; different-password recovery; expired/used tokens; simultaneous edits/sends | Partial | Earlier CI evidence remains revision-specific; follow-on isolated tests cover revoked draft access and concurrent/duplicate versioned replies; recovery simulations retained; live recovery and full multi-device/provider sends unverified |
| T5 | Provider timeouts/retries/duplicates/replay/unknown-sender/loops/unsafe files | Partial | Prior synthetic worker/inbound cases cover timeouts/retries/duplicates, authenticated replay, unknown/spoofed senders, loops and unsafe text files; live-provider ambiguity and broader file formats remain unverified. |
| T6 | SLA weekends/holidays/pauses/priority/reopen; report and satisfaction reconciliation | Pass | Local SLA/knowledge evidence plus operations 8/8 reconcile report counts and denominators, all-cycle satisfaction and fresh SLA breach/pending behavior; live acceptance separate. |
| T7 | CSV bad headers/duplicates; formula-safe exports; archive/backup identical-file restoration | Pass | Local imports reject bad headers/duplicates atomically; exports are formula-safe; archive and isolated backup restore retain identical file bytes; managed backup restore remains blocked under O4. |
| T8 | Pagination/concurrency datasets and measured timings | Pass | Local measured 125 inserted/128 visible, 25/page across 6 pages (143ms), export 100+28 rows (25ms); 4 writers: 1 commit/3 conflicts (19ms). Small synthetic case only. |
| T9 | Neander managed preview desktop HTTP/rendered check | Partial | Parent managed preview http://127.0.0.1:3000/: fresh HTTP200 and Resolve sign-in snapshot pass with setup warning; authenticated sign-in/ticket/Reports blocked by absent DATABASE_URL and approved role session. |
| T10 | Approved published app desktop and actual phone | Not run | No active deployment/published URL or maintainer approval; actual phone unavailable. Owner/platform must identify existing staging and approved URL; no publication. |
| T11 | Actual phone URL/roles/steps/screenshots if owner-run; distinguish local/simulation/preview/published/device | Partial | Current handover supplies exact owner phone steps/screenshots and private role procedure; eventual approved reachable URL and actual device results still required. |
| H1 | One bug spreadsheet: steps/expected/actual/environment/version/evidence/status/fix/retest | Partial | Single bugs.csv preserves earlier failures and records R-034/R-035 fixed/retested plus current preview/project/inventory/access limitations; live/device retests pending. |
| H2 | Published URL/Neander email/walkthrough/secure role access/permission-state-SLA rules/import samples/provider-scheduler/recovery/evidence | Partial | Existing handover now includes operations rules/samples, evidence, CI/PR, managed localhost preview and exact owner actions; no published URL/account email invented, live gates remain. |
| F1 | Preserve feature work/private repo/CI/maintainer review/protected main/existing records; owner approval before service/spend/access expansion | Partial | Private feature work/setup preserved; PR #3 exact ab09b96 head pushed, all CI jobs success; PR #2 open, protected-main and maintainer review remain; publication not approved. |
| F2 | Focused PR then independent work around blockers | Partial | Existing PR #3 base neander/solace-minted-quiver while PR #2 open; pushed exact head and CI checked once; no duplicate PR/refresh/merge, review pending. |
| X1 | Excluded scope is not implemented by this patch | Pass | Source-change scope only; full excluded list retained verbatim below; not a runtime claim |

## Complete supplied requirements (verbatim)

Continue building Resolve in the existing private repository, neanderhq/resolve. Resume the saved worktree on neander/solace-minted-quiver. Inspect the uncommitted changes and keep the working implementation. Use the requirements below as the source of truth for the complete delivery.

FIRST ACTION

Fix the access-control gaps in the existing ticket flow. Add the manager role, require an explicit grant for organization ticket access, and enforce group and record permissions on the server for reads and writes. Test members with and without a grant, staff inside and outside the permitted group, revoked users, and users from a second business. Rerun pnpm verify, pnpm test:phase, and the built-container Chromium suite. Update the bug log and handover, then open a focused draft PR. Continue with independent work while the PR is under review.

FULL PRODUCT REQUIREMENTS

1. Platform and branding. Build, test, and deploy through Neander using its hosting and database. Use Resolve branding in the UI, browser titles, email sender names and templates, reports, exports, and handover. Support one business and brand for teams of fewer than 500 employees. Do not cap customers or tickets at 500. Include authentication, password recovery, and sessions. Surface any email, scheduler, storage, licensing, access, or cost dependency before acting on it. No paid Neander plan or custom domain is required.

2. People and access. Implement real admin, manager, agent, and customer accounts, staff groups, contacts, organizations, and validated CSV import. Verify identity and enforce business, group, record, participant, and file permissions on the backend. Customers can access their own tickets and tickets explicitly shared with them. An email-domain match does not grant access. Revoke users and sessions while preserving history.

3. Customer portal and intake. Provide permission-aware help search, ticket forms and attachments, ticket lists and details, public replies, status, and reopening. Incoming mail from a new sender can enter triage without giving that sender access to existing tickets. Agents can log phone and walk-up contacts.

4. Agent workspace and lifecycle. Provide queues, priority, assignment, category, product, tags, filters, sorting, saved views, pagination, and authorized bulk actions. Support New, Open, Pending customer, Resolved, and Closed, including resolution details, close and reopen windows, and linked follow-ups for late replies.

5. Collaboration. Support public replies, private notes and files, mentions, canned replies, drafts, and agent presence. Let agents review To and CC and enforce authorization for participant changes. Keep private data out of customer payloads, email, search, notifications, and exports. Protect concurrent edits and sends, preserve drafts after failures or session expiry, and prevent duplicate sends.

6. Duplicate tickets. Allow same-requester merges when access rules are compatible. Preserve messages, files, visibility, IDs, history, and routing for old email threads. Make the secondary ticket read-only. Reject cross-business, different-requester, and incompatible-access merges. Related-ticket links never grant access.

7. Real two-way email. Prove that an incoming email with an attachment creates a ticket, an agent reply reaches the customer's inbox, and a customer reply threads back to the correct ticket. Use message metadata or opaque routing identifiers together with sender authorization. Authenticate provider callbacks. Handle unknown senders, spoofing, replay, duplicates, delays, loops, auto-replies, bounces, and retry failures. Show delivery errors and distinguish provider acceptance from actual inbox receipt. Verify real password-recovery email as well. Flag the exact sender, inbound routing, credentials, and configuration needed from the owner. Keep secrets server-side.

8. SLAs and automation. Track first human response and resolution by priority, tier, and group. Apply business hours, holidays, time zones, pauses, and escalations. Reassignment must preserve the clock. Priority changes and reopening must preserve elapsed time and breaches. Auto-receipts and private notes must not count as first responses. Add routing, active-agent round robin, follow-ups, and closure reminders. Prevent stale or duplicate jobs and automation loops.

9. Knowledge base and satisfaction. Support public, customer, and staff articles with categories and owners. Include draft, review, publish, archive, and revision restore. Issue one scoped satisfaction invitation per eligible cycle with one rating, an optional comment, and replay protection.

10. Reporting and operations. Report backlog, aging, workload, response and resolution times, SLA results, reopens, and satisfaction. Document counts and denominators and reconcile them against test data. Include authorized, spreadsheet-safe CSV exports and audit history. Support reassignment when an agent leaves, admin recovery, and archive/restore for tickets, articles, and files. Verify backup and recovery of conversations, files, and configuration. Use server validation, safe uploads and content handling, and atomic writes with conflict and retry handling.

ACCEPTANCE AND HANDOVER

Use synthetic data, real staff and customer test accounts, separate customer organizations, and a second support business. Verify the portal journey, live email round trip, participant changes, and merge behavior. Check that unauthorized users cannot access private notes, files, history, search results, or exports through the UI, URLs, or APIs. Test revoked sessions, different-password recovery, expired and used tokens, simultaneous edits and sends, provider timeouts and retries, duplicates and replay, unknown senders and loops, and unsafe files.

Verify SLA calculations across weekends, holidays, pauses, priority changes, and reopens. Reconcile reports and satisfaction results. Verify CSV rejection for bad headers and duplicates, formula-safe exports, and archive and backup restoration with identical files. Measure pagination and concurrency and report the datasets and timings.

Test both Neander preview and the approved published app on desktop and an actual phone. If I need to run the phone checks, provide the URL, role access, exact steps, and screenshots to capture. Record Pass, Partial, Blocked, or Not run with evidence. Distinguish local tests, simulations, managed preview, published tests, and actual-device results.

Maintain one bug spreadsheet for every app and Neander issue, fixed or unresolved. Record reproduction steps, expected and actual results, environment and version, screenshots or logs, status, fix or workaround, and retest results. Deliver the published URL, Neander account email, walkthrough, secure test-role access, permissions and ticket-state rules, SLA rules, import samples, provider and scheduler setup, recovery instructions, and all referenced evidence.

WORKFLOW

Use feature branches and focused PRs. Preserve CI and maintainer review. Keep the repository private and leave public release to the client or maintainer after acceptance. Preserve existing records and accounts. Continue independent work when a provider or platform dependency is blocked. Flag the exact blocker and owner action before provisioning a service, creating a provider account, incurring costs, or expanding access.

Excluded scope: chat, AI features, voice or social integrations, multi-brand, billing and payments, refunds, CRM, SSO, ticket splitting, cross-requester merging, enterprise workflow or workforce tools, native apps, and ITSM asset, problem, or change modules.

Start with the permission fixes and first product PR, then continue through the full scope. Use the acceptance checklist to track progress through delivery.
