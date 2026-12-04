# ColdChainGuard Devpost submission

This file is the single source of truth for the ColdChainGuard Devpost page. Every number here was produced by the command printed beside it on 2026-12-03. Re-run the commands before posting if the code changes.

The live workbench is at <https://aariv.xyz/coldchainguard/>.

## Tagline

Rehearse a vaccine cold-chain failure before it happens, on fictional lots, and see plainly when no plan is enough.

## Inspiration

A vaccine dose has two ways to fail between the depot and the clinic. Heat spends a vial monitor's budget, and one uninterrupted hour below the freeze threshold trips a freeze alarm. In a 2017 review of 45 cold-chain monitoring studies, the share of vaccine exposure to temperatures below the recommended range during storage was 33% in wealthier countries and 37.1% in lower income countries ([Hanson et al., Vaccine](https://doi.org/10.1016/j.vaccine.2016.09.070)). That review measured exposure, not doses lost.

A temperature chart shows that a failure happened. It does not say which lots are affected, when the first hold occurs, or whether any plan the team can actually run avoids it. We built ColdChainGuard to carry the chart through to that decision.

We also wanted the tool to be allowed to lose. In the Heat dome blackout the best plan still leaves doses on modeled hold before anyone can transfer them. The honest result there is that a different emergency response is needed, and the workbench says so instead of presenting a plan as safe.

## The problem

Three presets, 72 hours and 560 fictional doses:

| Preset | Doses on modeled hold, unmanaged | Doses on modeled hold, best plan | Verdict |
| --- | --- | --- | --- |
| Monsoon outage | 120 of 560 | 0 of 560 | All lots avoid both modeled alarms |
| Heat dome blackout | 200 of 560 | 120 of 560 | Emergency response needed in this exercise |
| Outreach carrier | 300 of 560 | 0 of 560 | All lots avoid both modeled alarms |

```sh
node --input-type=module -e "import('./src/model.js').then(m => ['monsoon','dome','outreach'].forEach(s => { const r = m.simulate(m.defaults(s)); console.log(s, r.baseline.flagged, r.best.flagged, r.best.doses, r.emergency) }))"
```

The Heat dome blackout is the hard case. The first modeled hold comes at hour 12.6, before the earliest staffed transfer at hour 16.

## What it does

- **72-hour planner.** A lumped thermal model drives a fictional fridge through a power cut, a heat dome or an outreach session, with door openings, pack conditioning and a staffed transfer. The workbench compares the unmanaged response with the best of every batched access window, pack choice and half-hour transfer slot, and ranks plans by doses without hold, then freeze alarms, then time to first band exit.
- **Last-mile carrier comparator.** A second model walks a consignment through four legs, central depot, district hub, an unconditioned vehicle and a clinic holding stage. It compares an unmanaged cold box with five carrier interventions under heatwave, outage and freeze presets, and reports mean kinetic temperature, the coldest reading, the worst vial monitor stage, doses preserved and doses saved per `$100`.
- **Exports that verify themselves.** A one-page action sheet prints in English or Spanish. A signed excursion certificate exports as JSON, CSV or Markdown and carries a SHA-256 digest. Loading it back recomputes the digest and replays the comparison, so a changed number fails even if the digest is recomputed. There are also a calendar check-in, an excursion CSV, a sealed AES-256-GCM handoff link with a separate key, and preset links in the address bar.

## How we built it

Plain HTML, CSS and JavaScript with no build step. The page runs offline after its first load through a service worker that caches only its own directory.

- Vial monitor wear follows an Arrhenius rate fitted to two WHO PQS calibration points for each monitor class. Isothermal segments integrate analytically, and temperature ramps use Gauss-Legendre quadrature with bisection for the crossing hour.
- The chamber and the phase-change pack exchange heat every five minutes with separate enthalpy bookkeeping, so energy is conserved at each step.
- Mean kinetic temperature uses the Arrhenius kernel integrated analytically per leg. For a non-constant trace it is always above the arithmetic mean, and the in-page self-tests prove it.
- SHA-256 is implemented in pure JavaScript and checked against FIPS 180-4 known-answer vectors, so certificate signing needs no library.
- The unit suite uses the Node.js built-in test runner. The optional property fuzz suite uses fast-check as a development dependency.

## Challenges we ran into

- Sampling inside a route leg. Cumulative sampling reused the running temperature as each sample's starting point instead of the leg's starting temperature. The fix keeps each leg's starting temperature and adds regressions for analytic relaxation, leg continuity and holdover expiry.
- A wide table on a phone. The comparator's cells hold visually hidden labels, and without a positioned scroll wrapper they escaped their clip and widened the page to 949 pixels at an 820 pixel viewport.
- Two measures that disagree. Time to first band exit can improve while the number of doses on hold gets worse, which is why plans are ranked in a fixed order rather than by one blended score. The heat dome shows the conflict.
- A number that kept going stale. The unit suite grew from 397 to 690 tests in one update and has grown since, and the count quoted in the narration and the README had to be corrected more than once. The count on this page is the one `npm test` prints today.

## Accomplishments that we are proud of

- The tool reports a loss. The Heat dome blackout ends on "Emergency response needed in this exercise" with 120 of 560 doses still on modeled hold.
- Every public number can be reproduced. Each figure on this page comes from a one-line command that runs the same model the page uses.
- The certificate check replays the model. A tampered file fails even when the digest is recomputed, because the comparison is run again.
- The comparator result is not the obvious one. In heatwave transit at a `$500` cap, a `$90` conditioned ice-pack guard preserves all 560 doses, while the `$420` solar fridge and the `$240` reroute preserve no more than the unmanaged box.

| Carrier | Illustrative cost | Doses preserved | Within the `$500` cap | Doses saved per `$100` |
| --- | --- | --- | --- | --- |
| Baseline cold box | `$45` | 440 of 560 | baseline | n/a |
| 5 °C PCM liner | `$160` | 560 of 560 | yes | 104.3 |
| Conditioned ice-pack freeze guard | `$90` | 560 of 560 | yes | 266.7 |
| Solar direct-drive clinic fridge | `$420` | 440 of 560 | yes | n/a |
| Telemetry + express reroute | `$240` | 440 of 560 | yes | n/a |
| Combined WHO PQS last-mile kit | `$560` | 560 of 560 | no | 23.3 |

```sh
node --input-type=module -e "import('./src/route.js').then(m => { const c = m.compareRoutes(m.routeDefaults()); const row = (k, o) => console.log(k, o.preserved, o.doses, o.costUsd, o.withinBudget); row('coldbox', c.baseline); c.options.forEach(o => row(o.key, o)) })"
```

## What we learned

- A simulator earns trust by refusing to win. The preset people remember is the one where the tool says that no available plan is enough.
- State the problem before the model. The first screen now opens on why a dose fails and how often cold storage runs too cold, and the hard case is one click away.
- Cite what a number measures. The study we quote measured exposure to temperatures below the recommended range. It did not measure doses lost, and the page says so.
- A hand-copied count drifts. Quoting a test total in prose invites staleness, so the total on this page is tied to the command that prints it.

## What's next

Re-record the walkthrough around the last-mile carrier comparator, add a transport leg with a transit time and a receiving-capacity limit, and let a rehearsal import several budget caps at once so a team can see where spending stops buying doses.

## Built with

Plain HTML, CSS and JavaScript, SVG charts, a service worker for offline use, and two bundled open-licensed fonts (Barlow Condensed and Source Sans 3, SIL Open Font License). Node.js provides the built-in test runner for development.

## Verification

| Check | Result | Command |
| --- | --- | --- |
| Unit suite | 724 pass, 0 fail | `npm test` |
| Property fuzz suite | 6 pass, 0 fail | `npm ci --ignore-scripts`, then `npm run test:fuzz` |
| Headless Chrome check | passes at 1440x900 and 390x844 | `npm run test:browser` |
| Chrome faults | 0 console errors, 0 page errors, 0 external page requests, 0 HTTP errors | `npm run test:browser` |
| In-page self-tests | 15 of 15 pass | **Run self-tests** in the workbench |
| Runtime dependencies | 0 | `package.json` lists one development dependency only |

The unit suite, the Chrome check and the app itself need no install step. Only the property fuzz suite installs a development dependency.

## Screenshots

| File | Shows |
| --- | --- |
| `docs/desktop.png` | The first screen at 1440x900, with the problem statement, the judge demo button, the hard-case shortcut, the Monsoon outage trace and the plan comparison |
| `docs/judge-proof.png` | The live proof card after the thirty second judge demo, with the incident totals and the Heat dome blackout left on modeled hold |
| `docs/comparator.png` | The last-mile carrier comparator in heatwave transit, with the multi-leg trace, the vial monitor wear, the selected intervention and the carrier table |
| `docs/excursion.png` | The Outreach carrier at hour 1, where the unmanaged trace reads -1.6 °C and one freeze alarm is logged |

## What this is not

- Education only. Not a medical device or clinical release authorization.
- Every lot, weather sequence, equipment parameter and carrier cost is synthetic or an illustrative planning rate.
- A modeled hold is not proof of spoilage. The heat budget tracks a modeled indicator, not vaccine potency.
- A digest is a consistency check, not a signature or proof of who authored a file.
- No laboratory, human-subject or clinical outcome data were collected.

## Judge demo

1. Open the live workbench. The first screen states the problem and shows the Monsoon outage beside the plan comparison.
2. Press **Run 30s Judge Demo**. The Monsoon outage, the Outreach carrier and the Heat dome blackout replay for ten seconds each on the live model, and the proof card beside the button reports the measured doses on hold, freeze alarm intervals, band exit time and plans ranked for each one before totaling them.
3. Press **See the hard case**. The Heat dome blackout loads and the verdict reads "Emergency response needed in this exercise".
4. Drag **Inspect hour** to read the unmanaged and optimized temperatures at any hour.
5. Scroll to **Last-mile carrier comparator** and lower the budget cap to `$100`. Only the conditioned ice-pack guard still fits.
6. Export a certificate, change one preserved-dose value in the file, and load it under **Verify certificate**. It is rejected.
7. Press **Run self-tests** and watch 15 of 15 pass.
8. Switch the network off and reload. The workbench reloads from its offline cache.

## Demo video

`video/narration.txt` and `video/steps.json` hold the narration and the timed click script. The narration script was corrected on December 4, 2026 to state the current unit suite count. The rendered walkthrough and its audio were produced on November 21, 2026, before the last-mile carrier comparator was added, so they do not show it. Do not present that video as a tour of the current build until it is re-recorded.

## AI tool assistance disclosure

This project was built with AI coding assistant tools for software engineering, test generation and documentation. Every number on this page comes from a command printed beside it.
