# Security

## Reporting a vulnerability

Report it privately through GitHub: on this repository's **Security** tab, choose
**Report a vulnerability**. Please don't open a public issue, pull request or discussion for it.

We answer within five working days, and tell you what we'll do and when.

In scope: this SDK, its mock mode, the multiplayer module and the protocol schema. If the problem is
in the MIOTI Games platform itself (the Play Shell, the room service or an API), report it the same
way and we'll route it.

## Supported versions

Only the latest release gets security fixes.

## Verifying a release

Each release is built by GitHub Actions from a signed tag. Its assets come with `SHA256SUMS` and a
GitHub artifact attestation:

```sh
sha256sum --check SHA256SUMS
gh attestation verify mioti-sdk.iife.js --repo MitoiGames/mioti-sdk-js
```
