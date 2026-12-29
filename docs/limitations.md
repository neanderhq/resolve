# Operational boundaries

- PostgreSQL and exact APP_ORIGIN are required. Accounts use database-backed opaque sessions, scrypt password hashes, workspace roles and explicit ticket grants. Organization membership by itself never grants ticket access.
- TXT, PDF, JPEG and PNG files are protected downloads with a **256 KiB per-file** cap, five files per message and 100 per ticket. Parsing uses bounded workers, size/page/pixel limits and preserves original bytes. This is not unlimited storage or a malware-scanning service.
- The Neander email binding supports outbound receipts and authenticated plain-text inbox ingestion on a published inbox. Managed inbound attachments (the app only warns when an email seems to mention files), delivery/delay/bounce/complaint events and some historical loop signals are unavailable. SES acceptance only confirms a submission. Delayed confirmation can cause a duplicate.
- SLA routing, reminders, ticket email dispatch and inbox polling use the declared Neander schedule after an administrator enables scheduled checks. Hosted mail coverage requires an authorized published inbox, active SES receipt rule and approved test mailboxes.
- Local Chromium responsive checks do not certify a physical phone, managed preview, production deployment or live provider delivery. The original staff-demo login was not reused; template credentials are freshly generated for fictional accounts.
- Database backup/restore is an operator task on isolated copies; the repository includes a byte-preservation test, not a hosted backup service.
