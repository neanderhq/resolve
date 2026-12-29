# Core ticket access policy

Core support access rules. The PostgreSQL and built-image suites exercise these boundaries.
Every role is restricted to its authenticated business; IDs, submitted business
IDs, email domains, assignments and related organization fields cannot override it.

| Capability | Administrator | Manager | Agent | Customer |
| --- | --- | --- | --- | --- |
| Ticket lists, queue counts, detail and public messages | Business-wide | Member groups or explicit person grant | Member groups or explicit person grant | Own, explicit person grant, or explicit organization-ticket grant |
| Public reply and resolve/reopen | Business-wide | Same ticket scope | Same ticket scope | Same ticket scope |
| Private notes | Business-wide | Same ticket scope | Same ticket scope | Never; excluded in SQL and returned payloads |
| Ungrouped triage | Yes | Explicit person grant only | Explicit person grant only | Own or explicitly granted public flow only |
| Mark an email ticket as spam | Yes | Same ticket scope | Same ticket scope | No |
| Undo spam on a ticket | Yes | Only what they marked themselves | Same as manager | No |
| Email triage and the Spam tab | Yes | No | No | No |
| Create a ticket for a customer | Any active business customer; group optional | Only a requester already visible in permitted tickets; choose own member group | Same as manager | Self only; group/requester/org input cannot override intake |
| Assign within an existing group, change priority through assignment | Yes | Only if member of current group; assignee active and in that group | Same as manager | No |
| Move groups or to/from ungrouped triage | Yes | No, including between two member groups | No | No |
| Directory and intake lookups | Business-wide | Self, member-group colleagues, permitted-ticket requesters; only member groups and permitted-ticket organizations | Same as manager | No directory or staff lookup |
| Assignee lookup | Active staff in current group (all business staff for ungrouped) | Only current group when assignment authorized | Same as manager | None |
| Create/edit people, organizations, groups; membership and account revocation | Yes | No | No | No |
| Grant/revoke a person or organization on a ticket | Yes | No | No | No |

Managers are genuine authenticated accounts, selectable at creation and displayed
as Support manager. They deliberately have no business-wide or permission-management
privileges. Their core-ticket permissions currently match an agent's. Knowledge publishing and other operational actions enforce their own manager/admin roles. Existing roles
are not promoted or converted. Role conversion remains out of scope.

## Explicit sharing

- `ticket_user_grants` authorizes one user on one ticket. For staff it includes
  ticket conversation operations and private notes, but not group routing or grant
  administration. For customers it includes only the public flow.
- `ticket_organization_grants` authorizes current active **customer** members of
  the named organization on **that one ticket**. Membership alone grants nothing.
  An administrator may explicitly grant a different same-business organization;
  the ticket's intake organization is descriptive, not authorization.
- Each grant is a deliberate administrator action in the ticket's Explicit ticket
  access panel. Grants start empty. Grant IDs and management data never appear in
  customer results. No domain-based enrollment or automatic sharing exists.
- Removing a grant removes that access path, not ownership, membership in a
  permitted staff group, or another explicit grant. To revoke all access,
  deactivate the account: sessions and recovery links are invalidated and history
  remains. An administrator can activate the account again: the person signs in
  anew, and earlier sessions and links stay ended. Both are recorded in Activity. Changing a customer's organization re-evaluates organization grants.
- Assignee status does not grant access. Removing staff group membership clears
  assignments in that group and removes access unless another explicit path exists.

## Server enforcement and revocation

`lib/resolve.ts` uses one visibility predicate for ticket detail, mutation lookup,
queue rows, counts and requester/organization lookup scope. Directory and assignment
choices are independently scoped; changing a form or guessing a same-business ID
cannot enlarge access. The origin-checked HTTP mutation route delegates to these
same functions; pages do not constitute the security boundary. Customer message
queries exclude private notes before rendering. Files, scoped reporting/exports,
participants and history apply server-side business and ticket authorization too.
Protected file downloads recheck current session and ticket/file access.

Each operation reloads the session, active user, role, memberships and grants from
Postgres; permissions are not cached in cookies. Transaction-scoped business
advisory locks allow concurrent reads but serialize core writes against reads and
other core writes, so a committed revocation affects the next operation (including
an already logged-in browser). A request authorized before revocation may finish
first; data already delivered cannot be recalled. Session/user row locks also
coordinate account deactivation with authentication. This conservative small-team
implementation serializes writes per business; production concurrency/timing
has not been certified by the local correctness suites. Direct SQL access is trusted administration and must
not be exposed to users; the application does not use database row-level security.

## Explicit, non-destructive migration

Review `migrations/002_ticket_permissions.sql`, back up the database, pause traffic
for coordinated migration plus application deployment, and run `pnpm db:migrate`
with a DDL-capable direct connection through approved secret configuration. This
command must use the intended database; local checks use disposable databases only.

Migration 001 is unchanged. Migration 002 expands the role check and adds two
business-scoped grant tables with composite foreign keys and creation attribution.
It does not rewrite, delete, seed, replace, reset passwords, promote users or
retroactively grant any access. Existing users/accounts/tickets/messages/groups/
sessions keep their IDs and history. Existing checksums remain valid; the migration
runner is transactional, advisory-locked, checksum tracked and repeatable.

Intentional behavior change: customers lose implicit organization access; staff
lose implicit business-wide access. Existing grouped tickets remain available to
their group members; ungrouped tickets require administrator triage or an explicit
person grant for staff. Administrators review and add only approved grants after
deploying. Do not auto-fill grants from domains, organizations, assignees or old
visibility, and do not rerun bootstrap on an existing database. Do not roll back
to the insecure application to restore access; use a reviewed forward migration
and preserve the database backup. Automatic rollback is not supplied.
