# Neander Customer Help Desk

Neander Customer Help Desk is an open-source customer-support workspace: a shared inbox, customer portal, scoped staff queues, public replies, private notes, protected attachments, a knowledge base, service targets and reporting. It takes inspiration from established help-desk products while keeping its own identity and implementation.

## Neander Customer Help Desk and Neander

This repository is a reusable [Neander](https://neander.ai) template. **Use Template** copies its source into a fresh project, initializes PostgreSQL and opens the normal publishing workflow. Continue with ordinary prompts, edit the code and republish. Use the local seed command to explore fictional sample data during development.

The template ships Juniper Support, two fictional customer organizations, six people, six conversations, useful help articles and synthetic TXT/PDF/JPEG/PNG attachments. No delivery accounts, customer records or provider credentials are included.

## Run locally

Use Node **24.22.3**, pnpm **11.18.0**, Python **3.12+**, Docker and PostgreSQL **16+**. Runtime pins are in mise.toml.

```sh
pnpm install --frozen-lockfile --ignore-scripts
python3 -m venv .venv
.venv/bin/pip install PyYAML==6.0.3
export PATH="$PWD/.venv/bin:$PATH"
docker compose -f .neander/compose.local.yaml up -d
cp .env.example .env.local
```

Set the ignored .env.local to the local database and exact browser origin:

```dotenv
DATABASE_URL=postgresql://resolve:resolve_local_only@127.0.0.1:5439/resolve
APP_ORIGIN=http://127.0.0.1:3000
```

Set the six per-account demo password variables shown in [.env.example](.env.example) in your ignored `.env.local`. Run `openssl rand -hex 24` separately for each account and share only that account's credential privately with its intended user.

```sh
pnpm db:migrate
pnpm db:seed:template
pnpm dev
```

Open http://127.0.0.1:3000. Sign in with admin@example.invalid (administrator), manager@example.invalid, agent@example.invalid or one of the three customer addresses (alex@example.invalid, jordan@example.invalid and bailey@example.invalid). Each account uses the password configured for that address. The .invalid addresses do not receive mail. Replace fictional accounts and rotate credentials before accepting real customer data. Rerunning initialization preserves all edited records and password hashes; it refuses an unrelated populated database.

Publish Neander Customer Help Desk in Neander and select **Set up Neander Customer Help Desk** on its sign-in page. Enter the email address you used to publish, then open the sign-in link to create the first administrator. In **Settings → People**, add a person. They get an invitation by email and choose their own password. You can also create a setup link on the person’s record and send it to them through a private channel. An invitation works once, for seven days, and a new one replaces it.

For scripted initialization without fictional fixtures, use `pnpm db:bootstrap` with BOOTSTRAP_BUSINESS, BOOTSTRAP_NAME and BOOTSTRAP_EMAIL (BOOTSTRAP_WORKSPACE sets the help centre address, which otherwise comes from the business name); pipe the initial password on standard input. Bootstrap refuses an existing business database. Never use test fixtures or bootstrap to overwrite existing accounts.

## Production and migrations

The canonical recipe is [.neander/compose.yaml](.neander/compose.yaml); library metadata and initialization commands are in [.neander/template.yaml](.neander/template.yaml). Database-backed Publish uses PostgreSQL with the supported nextjs-drizzle migration profile. Neander Customer Help Desk itself continues to use raw SQL and pg, not an ORM.

`migrations/*.sql` is the only editable schema source. The small generator produces a checksum-aware SQL bridge and Drizzle journal for Publish. After adding a new migration, run **pnpm db:publish:generate** and commit the generated files. Never change an already applied migration. The normal build fails if the bridge is stale. Both the ordinary db:migrate command and Publish accept a database initialized by the other, retain checksum validation and preserve existing records. The same generation command appends an adapter and journal entry for a new raw migration; existing generated entries stay immutable. See [migration maintenance](docs/migrations.md).

Set DATABASE_URL and exact HTTPS APP_ORIGIN in your deployment environment. Use the provider's certificate-verifying remote database URL (sslmode=verify-full) and separate migration/runtime roles as appropriate. Missing database or origin configuration fails clearly. The container runs as an unprivileged user; runtime secrets are read literally from Neander's secret bundle.

## Verify and contribute

```sh
pnpm verify
pnpm test:phase
pnpm audit --audit-level=low
docker build -f .neander/Dockerfile -t resolve:local .
NEANDER_TEMPLATE_IMAGE=resolve:local pnpm test:worker
NEANDER_TEMPLATE_IMAGE=resolve:local pnpm test:production
node scripts/verify-recovery.mjs --confirm-isolated
```

The integration and recovery suites own disposable loopback PostgreSQL containers. Production checks install Chromium with `pnpm exec playwright install --with-deps chromium` first. Template smoke (`pnpm test:template`) takes NEANDER_TEMPLATE_IMAGE and NEANDER_TEMPLATE_TEST_DATABASE_URL for an empty, migrated, disposable loopback database. It generates its own demo credentials and tests the actual image over HTTPS for sign-in, credential isolation, roles, attachments and persistent edits. Public CI runs the app, native image/browser tests, all-severity dependency/image audits and dependency review without cloud keys. The private Neander publisher verifies approved main revisions, publishes immutable images and registers metadata; public PRs cannot publish releases.

From a clean checkout with the project dependencies, Docker and Playwright Chromium available, run `pnpm gallery` to generate the ordered PNGs in `.neander/screenshots` from fictional data. `pnpm gallery --verify` captures twice using fresh app processes, databases and browser sessions, then compares their pixels without writing the checked-in PNGs.

An administrator can enable Neander’s five-minute SLA routing, escalation and reminder checks under **Settings → SLA policies → Scheduled checks**. Neander Customer Help Desk can finish deferred SLA calculations in the background after ticket activity, even with scheduled checks disabled. Outbound dispatch and inbound mail still use the existing optional mail setup.

See [security](SECURITY.md), [limitations](docs/limitations.md), [permissions](docs/permissions.md), [operations](docs/operations.md) and [verification coverage](docs/testing.md). MIT licensed; starter provenance remains in docs/starter-provenance.json.
