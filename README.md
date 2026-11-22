# Resolve

A private, responsive support workspace. Phase one adds real accounts, a customer
portal, staff ticket queues, public replies, private notes and resolve/reopen,
backed by Postgres/Neon. The next focused slice adds lifecycle states, saved drafts,
versioned replies and an offline-tested transactional email queue. It does not
send live ticket email or receive inbound mail yet. See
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

## Checks

```sh
pnpm verify
pnpm test:phase
pnpm audit --prod --audit-level high
pnpm exec playwright install chromium
docker build -f .neander/Dockerfile -t resolve:phase1 .
NEANDER_TEMPLATE_IMAGE=resolve:phase1 python3 scripts/test_entrypoint.py
NEANDER_TEMPLATE_IMAGE=resolve:phase1 pnpm test:production
```

CI runs `policy`, `app` and `production` on pull requests and main pushes. These
cover types, lint, health/security tests, repository policy, production build,
real isolated Postgres behavior, container entrypoint and actual Chromium account/
ticket flow. `test:phase` and `test:production` create and destroy their own Docker
Postgres test containers, with generated synthetic credentials. Neither touches
your configured database. Production tests run temporary test servers, not a
managed preview. See [coverage](docs/testing.md). No live mail is used in tests.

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
