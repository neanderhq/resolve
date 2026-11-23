# Resolve technical kickoff

1. The private `neanderhq/resolve` repository is already imported. Preserve its
   setup, runtime pins and source provenance; do not recreate it or change privacy.
2. Verify `main` requires policy/app/production checks and a valid maintainer
   CODEOWNERS review. Confirm green CI on the initialized commit.
3. Connect the existing GitHub repository as the canonical source in Neander.
   Verify the actual account can fetch, push a feature branch and open a PR.
4. Confirm a failing required check blocks merging; fix it and obtain maintainer
   review before merging. Add application tests as code is implemented.
5. Verify Neander Publish from approved main. The desktop can merge/push source
   into main; report any protected-branch incompatibility instead of bypassing it.
6. Keep the repository private. Public release uses docs/acceptance.md.

Phase-one setup, service prerequisites and current acceptance evidence are in
`docs/phase-one-handover.md`. Project scope and commercial terms are managed
outside this technical repository; this change does not buy or provision services.
