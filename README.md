# ColdChainGuard

ColdChainGuard is an offline browser workbench for rehearsing fictional vaccine
cold-chain disruptions. It compares an unmanaged response with a ranked set of
simulated plans across 72 hours, and a cold-box baseline against five carrier
interventions across a multi-leg last-mile route, then makes the result
inspectable and portable. It runs at https://aariv.xyz/coldchainguard/ in any
modern browser.

A vaccine dose can fail two ways between the depot and the clinic. Heat spends
a vial monitor's budget, and the modeled freeze alarm follows one uninterrupted
hour below -0.5 °C. In a 2017 review of 45 cold-chain monitoring studies, the
share of vaccine exposure to temperatures below the recommended range during
storage was 33% in wealthier countries and 37.1% in lower income countries
([Hanson et al., Vaccine](https://doi.org/10.1016/j.vaccine.2016.09.070)).
That review measured exposure, not doses lost or potency.

The Heat dome blackout is the honest case. Even the best plan leaves 120 of 560
doses on modeled hold, with the first hold near hour 12.6, before the earliest
staffed transfer at hour 16, so the workbench asks for an emergency response
instead of presenting a plan as safe. The **See the hard case** button on the
first screen opens that preset in one click.

**Run 30s Judge Demo** sits beside the problem statement. One press replays the
Monsoon outage, the Outreach carrier and the Heat dome blackout, ten seconds
each, on the same model that drives the workbench. A live proof card shows the
measured doses on hold, freeze alarm intervals, band exit time and the number of
plans the model ranked for each incident, then totals them. It ends on the
honest result, with the Heat dome blackout still on emergency hold. Touching a
preset or an assumption stops the demo and hands control back.

**Education only.** Not a medical device or clinical release authorization.
For real vaccines, follow physical VVM color checks, calibrated data logger
readings, and national immunization guidelines. A simulated hold neither proves
spoilage nor validates a product for use. No actual vaccine inventory or patient
information is accepted or needed.

## Run and verify

Node.js 22 or later. The app, the unit suite and the Chrome check need no
install step, runtime packages, hosted APIs, or CDNs. Only the optional
property fuzz suite installs one development dependency.

```sh
npm start
nice -n 15 npm test
nice -n 15 npm run test:browser
npm run verify -- coldchainguard-monsoon.json
npm ci --ignore-scripts
nice -n 15 npm run test:fuzz
```

Open `http://127.0.0.1:4173/coldchainguard/`. For static HTTPS hosting, publish
`index.html`, `styles.css`, `icon.svg`, `sw.js`, `src/`, and `assets/` together
under `/coldchainguard/`. Serve the bare path with a trailing-slash redirect.
The service worker controls only its own directory; after its first successful
install and the **Offline ready** badge, the app can reload without a network.
Bump the worker cache version when changing the shell. Static hosts should
also serve the CSP in `scripts/serve.mjs` as a response header, including
`frame-ancestors 'none'`, which cannot be enforced via an HTML meta element.

The Chrome test uses an isolated throwaway profile. Set `CHROME_BIN` if Chrome
is not at the default macOS application path or on Linux's `PATH`.

## Indicator models

[WHO PQS E006/IN05.4 Table 1a and verification protocol](https://extranet.who.int/prequal/sites/default/files/document_files/who_pqs_e006_in05_vp.4.pdf)
give maximum time-to-endpoint test limits at the two calibration temperatures
for each VVM class modeled here.

| VVM | 37 °C | Second fit point | Separate 5 °C minimum |
| --- | --- | --- | --- |
| VVM2 | 2 days | 225 days at 5 °C | Not applicable |
| VVM7 | 7 days | 45 days at 25 °C | At least 2 years |
| VVM14 | 14 days | 90 days at 25 °C | At least 3 years |
| VVM30 | 30 days | 193 days at 25 °C | At least 4 years |

We fit `ln(k)` against `1/T` at each pair, where `T` is kelvin and `k` is in
inverse hours. `k = A exp(-Ea/(RT))`. A normalized remaining exposure budget is
`max(0, 1 - initial exposure - integral(k dt))`. Under the first-order
reaction model the unreacted fraction would scale as `exp(-integral(k dt))`;
we show remaining distance to the chosen normalized endpoint, not that fraction
and not a potency estimate. Isothermal exposure is integrated analytically;
linear temperature ramps use eight-point Gauss-Legendre quadrature over panels
of at most 40 °C, and bisection locates a threshold crossing. Low-temperature extrapolations are model
outputs, not measured shelf life.

The independent freeze rule is strictly below -0.5 °C for one uninterrupted hour,
using linear interpolation within each segment. This is an idealized
[WHO PQS freeze indicator](https://extranet.who.int/prequal/sites/default/files/document_files/PQS_E006_IN03.1.pdf),
without sensor noise or product-specific tolerances. The alarm applies to
fictional lots classified as freeze-sensitive, not just alum-adjuvanted
products. [WHO temperature sensitivity guidance](https://cdn.who.int/media/docs/default-source/immunization/supply-chain/temperature-sensitivity-of-vaccines.pdf)
distinguishes formulations and unopened versus reconstituted vaccines. The lot
names, VVM assignments, opening state and starting exposure are scenario inputs,
not assignments to specific commercial products.

## Thermal model and planning

The chamber is a lumped heat capacity `C` coupled to ambient through
conductance `UA = 1/R`. A sinusoidal synthetic ambient cycle drives the wall
flux. Door openings add conductance at selected times. A thermostat removes
up to the specified cooling power when power is available. Each five-minute
step adds wall/door, cooling and pack energy to the chamber and subtracts the
same pack energy from the pack. The pack has separate solid/liquid heat
capacities and a constant-temperature latent enthalpy interval. All equipment
parameters, weather and access schedules are illustrative, not fitted to field
data. They describe a single fully mixed chamber, not a map of vial surfaces.

The unmanaged plan uses scattered access, unconditioned ice for the carrier,
and a late transfer if available. The optimized comparison considers two
batched access windows, the chosen pack conditioning, every available half-hour
transfer slot, and the unmanaged access and pack-out with or without transfer. It ranks
most doses with neither trigger first, then fewer freeze-flagged doses and
freeze alarms, then later first exit from 2 to 8 °C, then later transfer. A
receiving unit is idealized as 5 °C immediately from transfer through hour 72.
There is no transport, recovery lag, inventory movement capacity or equipment
validation model. If every candidate flags a lot, the tool reports that an
emergency response must be evaluated instead of presenting the plan as safe.

First band exit is an independent measure of elapsed time inside the band,
including time in the idealized receiving unit. It is capped at 72 hours
and is not passive equipment holdover after transfer. It can decrease while
the number of modeled holds also decreases; the heat dome demonstrates this
decision conflict.

## Route comparator

A second, independent model walks a fictional consignment through four legs:
central depot, district hub, an unconditioned vehicle last mile, and a clinic
holding stage. Three preset scenarios (heatwave transit, rural power outage,
accidental freeze) set leg temperatures and durations; sliders adjust the
ambient shift, last-mile hours, and an intervention budget cap. Each leg
integrates the same VVM wear integral lot by lot, so a lot that crosses its
endpoint upstream stays flagged downstream.

Mean kinetic temperature uses the Arrhenius kernel with a disclosed activation
energy of 83.14472 kJ/mol, integrated analytically per leg. For non-constant
traces `MKT > arithmetic mean` by Jensen's inequality; the in-page self-tests
prove this. A trace whose minimum reaches 0 °C or below flags every
freeze-sensitive lot regardless of recovery.

The baseline is an unmanaged cold box with unconditioned ice. The five
interventions are a 5 °C phase-change liner, conditioned ice packs, a solar
direct-drive clinic fridge, excursion telemetry with an express reroute, and a
combined last-mile kit. Costs are illustrative planning rates per route, not
quotes; the saved per `$100` column divides modeled preserved doses by that
rate. No option is presented as validated equipment.

![Last-mile carrier comparator in heatwave transit](docs/comparator.png)

In the default heatwave transit at a `$500` budget cap, the unmanaged cold box
preserves 440 of 560 doses. The conditioned ice-pack freeze guard at an
illustrative `$90` and the 5 °C phase-change liner at `$160` each preserve all
560 doses, while the solar clinic fridge at `$420` and the telemetry reroute at
`$240` preserve no more doses than the baseline in this scenario. The combined
last-mile kit preserves all 560 doses but exceeds the cap at `$560`. The
baseline mean kinetic temperature is 25.8 °C against an arithmetic mean of
18.0 °C, the gap the Jensen inequality proof predicts for a non-constant trace.

## Exports and boundaries

- One-page exercise action sheet in English or Spanish.
- Signed excursion certificate as JSON, CSV or Markdown. A pure-JavaScript
  FIPS 180-4 SHA-256 digest covers a canonical payload of the route inputs and
  per-carrier results; verification recomputes the digest and replays the
  comparison, so a tampered payload fails even with a recomputed digest. This
  is a tamper check, not an attestation.
- URL-hash bookmarking. `#ccg=` encodes scenario, budget, shift, hours and
  carrier; the bookmark button writes the current comparator state to the
  address bar and a valid hash restores it on load.
- RFC 5545 UTC calendar event with a display alarm; choose the exercise date
  before importing. Calendar-client handling of alarms varies.
- Excursion CSV with quoted fields and neutralization for spreadsheet formulas.
- AES-256-GCM sealed fragment with a fresh random key and nonce. The key is
  shown separately and is not sent to a server or included in the link. Share
  them separately. A fragment can still be retained in browser history or
  exposed to browser extensions. Never include real clinic data.
- Canonical JSON with sorted keys, finite numbers, and simulation values rounded
  to eight decimal places. The digest covers the payload, not its container.
  Replay verifies the outputs as well as the digest. This is a consistency
  check, not a signature, timestamp or proof that a person authored the file.

## Evaluation boundary

The 724-test unit suite and six deterministic property fuzz tests check the
reference endpoints, physical bookkeeping, analytic RC convergence,
interpolated alarm durations, seeded input variation, optimizer dominance,
export formats and cryptographic rejection cases, plus the comparator's MKT
Jensen inequality, VVM wear monotonicity, freeze-alarm invariant,
route-stage bookkeeping, SHA-256 known-answer vectors, certificate
tamper rejection, CSV escaping and hash-preset round trips. The in-page
**Run self-tests** panel executes the same invariant proofs live.
Ramp integration is compared with a converged composite Simpson reference.
A coarse numerical reference can contribute more error than the rule it is
checking; confirm convergence before diagnosing a discrepancy as a model error.
Chrome checks the actual interactive surface at 1440x900 and 390x844, the full
thirty second judge demo, both print languages, downloads, carrier presets,
certificate verification, and a reload with page networking disabled. It is
not a medical or field evaluation. No laboratory, human-subject or clinical
outcome data were collected.
