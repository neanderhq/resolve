# Operational boundaries

- PostgreSQL and exact APP_ORIGIN are required. Accounts use database-backed opaque sessions, scrypt password hashes, workspace roles and explicit ticket grants. Organization membership by itself never grants ticket access.
- TXT, PDF, JPEG and PNG files are protected downloads with a **256 KiB per-file** cap, five files per message and 100 per ticket. Parsing uses bounded workers, size/page/pixel limits and preserves original bytes. This is not unlimited storage or a malware-scanning service.
- Recovery and outgoing/inbound email require your own Resend configuration, verified sender/receiving domains and authenticated provider callbacks. A configured address or a provider-accepted message is not proof of delivery. No mailbox/provider is provisioned by this template.
- SLA routing, escalation and reminders use the declared Neander schedule after an administrator enables scheduled checks. Mail dispatch remains a bounded one-shot operation requiring its existing mail and runner configuration.
- Local Chromium responsive checks do not certify a physical phone, managed preview, production deployment or live provider delivery. The original staff-demo login was not reused; template credentials are freshly generated for fictional accounts.
- Database backup/restore is an operator task on isolated copies; the repository includes a byte-preservation test, not a hosted backup service.
