# Working on the Cockpit

## Boundaries

- All data comes from the ledger's API. The only other external contact is the sign-in provider.
- Authorization uses the provider's immutable user ID and never a login name.
- The sign-in token is discarded once the identity is known. Sessions are sealed cookies with an expiry. Never log session or token values.
- Escape dynamic output through Rust or Lit templates. Use no inline scripts or styles. Load scripts, styles and images and make connections only from the same origin. Use adopted stylesheets for Shadow DOM styles.

## Visual checks

- Check visual changes in a real browser with browser automation against the local fixture preview. Start it with `PREVIEW_PORT=0 mise run preview`, use the address printed by that process and stop it when you are done. Cover the light and dark theme, 320 CSS pixels width, 200 percent zoom and visible keyboard focus. Keep screenshots out of commits.
- For every issue that changes the interface, measure the affected views before and after the change with `mise run review -- --base REF <view>` ([README](README.md#build-and-test)): it starts and stops its own preview, measures `REF` and the working tree and prints the differences, so no before measurement is needed ahead of the first code change. Read `differences` and `after.failures` first. Record the numbers as principle 9 of the [interface principles](https://github.com/please-behave/why/blob/main/brand/interface-principles.md) requires. A new interface element has no before value (`added`), so record only the after numbers for it.
- Views declare layout only. `tools/view-styles/view-styles.test.ts` fails on borders, backgrounds, radii, shadows, colors, font size and weight in view styles; allow an exception with a reason in `tools/view-styles/exceptions.ts` (DEC-0019).
- Add a fixture for every new visual case to the matching module in `tools/preview/fixtures/`, exported through `tools/preview/fixtures.mjs` when a test or page needs it; the fixture test keeps the responses in the shape of the API client. A test that is not about the new fixture must not change: derive expected counts and collections from the fixtures (`fixtureCounts`, `repositoryHealth`) and select a specific fixture by name or property, never by position or total.

### On-request UI review

An independent review of the interface runs only when someone requests it. Use the general review by default or the consistency and comprehension review when requested. An on-request review does not replace the per-issue measurements above. For each review, start the [fixture preview](README.md#build-and-test) and open `/preview/review`.

#### General review

- Scope: take the scope that was named. Without one, review the dashboard, releases, deployments and attestations at 1440 and 320 CSS pixels in the light theme.
- Procedure: read the measured numbers before looking at images. Judge each view against the [interface principles](https://github.com/please-behave/why/blob/main/brand/interface-principles.md), the question the view answers according to its requirement in `why/requirements/`, hierarchy, density, consistency, states and keyboard focus.
- Aim for at most about fifteen findings.

#### Consistency and comprehension review

- Start with the [open cockpit issues](https://github.com/please-behave/cockpit/issues?q=is%3Aissue+is%3Aopen). For each observation an open issue already covers, name the matching issue instead of reporting the observation again.
- Read the view manifest at `/preview/review-cases.json` and the sheet's consistency inventory before looking at any image.
- Go through every manifest view, including detail pages and fixture states. Compare forms, popups and visible formats across views and judge each against the applicable [display forms rules](https://github.com/please-behave/why/blob/main/brand/interface-principles.md#display-forms). Report every uncovered deviation with the relevant inventory entry as evidence. Inspect the view directly for details the inventory does not capture and note any gaps in the evidence.
- For each view, list what a first-time viewer could not understand, including unexplained terms or abbreviations, unlabeled values and controls whose effect is unstated. Mark each observation as measured or as impression.

#### Report

Rank findings by weight. Give each finding a location, evidence marked as measured or as impression, the principle or requirement it touches and a small suggestion. End with what was and was not checked. Edit nothing and create no issues.
