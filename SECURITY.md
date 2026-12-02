# Security policy

## Reporting a vulnerability

Use the private GitHub Security Advisory form at [Report a vulnerability](https://github.com/draarivpatel-ui/coldchainguard/security/advisories/new). Do not open a public issue, pull request or discussion with exploit details.

Never include a live secret, token, cookie, private key, victim hostname or proprietary payload in a report. Use synthetic values and redacted transcripts.

## Supported versions

| Version | Status |
| --- | --- |
| latest `main` | Supported |

Security fixes are applied to the latest state of the default branch.

## Scope

This policy covers the static ColdChainGuard browser application, including scenario and route inputs, thermal and indicator models, the service worker, local persistence, URL-hash state, print output, certificates and exports.

In scope:

- A cross-site scripting or HTML injection path through scenario data, route data, share links, imported files, certificate fields or report output.
- A service worker or cache-control flaw that serves attacker-controlled application code across an update.
- A share-link decoder, imported scenario parser or serialization flaw that bypasses validation, corrupts another scenario, or executes attacker-controlled code.
- A report, certificate or spreadsheet export flaw that makes generated output execute a formula or script when opened.
- A local-only boundary flaw that sends scenario content off the device without a clear user action.

Out of scope:

- Browser vulnerabilities, operating system compromise or physical access to the machine.
- Damage caused by modified copies of the static application that do not come from this repository.
- Clinical, medical-device or release-authorization decisions, which are outside the educational purpose of the application.
- The accuracy limits documented for the fictional scenarios and simplified thermal or indicator models, unless a report shows a specific validation or output integrity failure.

## Coordinated disclosure

- Acknowledgment: within 3 business days.
- Initial triage: within 14 calendar days.
- Fix or mitigation target: within 90 calendar days for confirmed reports.
- Coordinated public disclosure: up to 90 days by default, adjusted by mutual agreement when exploitation or user risk requires a different date.
