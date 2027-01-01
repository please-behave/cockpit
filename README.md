# Cockpit

[![build](https://github.com/please-behave/cockpit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/please-behave/cockpit/actions/workflows/ci.yml) [![audit](https://github.com/please-behave/cockpit/actions/workflows/dependency-audit.yml/badge.svg?branch=main)](https://github.com/please-behave/cockpit/actions/workflows/dependency-audit.yml) [![release](https://img.shields.io/github/v/release/please-behave/cockpit?display_name=tag&sort=semver)](https://github.com/please-behave/cockpit/releases) [![license](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-3949ab.svg)](https://polyformproject.org/licenses/noncommercial/1.0.0/)

[![tests](https://christianpflugradt.github.io/badges-and-stuff/please-behave-cockpit/tests.svg)](https://christianpflugradt.github.io/badges-and-stuff/) [![coverage](https://christianpflugradt.github.io/badges-and-stuff/please-behave-cockpit/coverage.svg)](https://christianpflugradt.github.io/badges-and-stuff/) [![LOC](https://christianpflugradt.github.io/badges-and-stuff/please-behave-cockpit/loc.svg)](https://christianpflugradt.github.io/badges-and-stuff/)

The cockpit of the Please Behave platform.

To run it, use a version of the [Please Behave platform](https://github.com/please-behave/platform): it names versions of all components that were tested together and explains the installation.

It is released as the container image `ghcr.io/please-behave/cockpit`. The purpose and principles of Please Behave are in the [Why repository](https://github.com/please-behave/why).

The cockpit keeps its [requirements, decisions and API contracts](why/README.md) alongside the code.

## Build and test

From a fresh checkout, run:

```sh
mise install
mise run setup
mise exec -- cargo test --locked
```

Setup fetches the read schemas of the ledger release pinned as
`LEDGER_SCHEMA_VERSION` in `mise.toml` into the git-ignored `vendor/ledger-schemas`,
installs frontend dependencies from `frontend/package-lock.json`, builds
`frontend/dist`, and fetches locked Cargo dependencies. The Rust build embeds
the Vite application shell, sign-in page, assets and ledger schemas at compile time.
The cockpit uses the pinned schemas to validate successful ledger reads and accepts
unknown object fields introduced by later ledger releases
([DEC-0023](why/decisions/DEC-0023.yaml)). The cockpit needs a ledger of release 4.4.0 or later. Tests stay offline once setup has run. Run `mise run frontend-build`
after editing the frontend and before invoking Cargo directly. `mise run build`
builds the frontend and the release executable in that order. CI uses the
setup task, and the container build generates the assets and fetches the schemas in its Node stages.

The catalog's TypeScript ruleset checks tracked JavaScript and TypeScript with
Biome and type-checks the project
in `frontend/tsconfig.json`. Frontend type checks and tests can also run on
their own:

```sh
mise exec -- npm --prefix frontend run typecheck
mise exec -- npm --prefix frontend test
```

To run a single test file, also one under `tools/`, start Vitest from
`frontend/`. It takes its jsdom environment and the list of test files from
`frontend/vite.config.ts`, so `npx vitest` in the repository root fails with
`window is not defined`.

```sh
cd frontend && mise exec -- npx vitest run src/activity.test.ts
cd frontend && mise exec -- npx vitest run ../tools/preview/review.test.ts
```

Vitest allows 15 seconds per test in CI, where jsdom and coverage run alongside
other checks. Local runs use Vitest's five-second timeout.

The Statistics workflow counts passing Cargo and Vitest tests. The coverage
badge divides the covered lines by the measurable lines across the Rust backend
and TypeScript frontend. The LOC badge counts Rust, TypeScript, CSS and HTML
code in the shipped application. Test files, preview code and generated assets
are outside the LOC scope.

The catalog's Python ruleset lints, formats and type-checks the workflow scripts
in `.github/scripts` with Ruff and basedpyright, configured in `.ruff.toml` and
`pyrightconfig.json`.

The catalog's Rust ruleset checks the crate with Clippy, rustfmt and
cargo-machete. The lint levels are in `[lints]` of `Cargo.toml`, the thresholds
in `clippy.toml`; inline `allow` and `expect` attributes are not accepted.

Preview the frontend with fixture data, without a ledger, database, network
or sign-in:

```sh
mise run preview
```

The task builds the frontend and serves it at `http://127.0.0.1:8090/` (set
`PREVIEW_PORT` to choose another port). For visual checks, let the operating
system choose a free port:

```sh
PREVIEW_PORT=0 mise run preview
```

Wait for `Preview with fixture data at ...` in that run's output and use the
printed address for the check. To measure the review sheet from a script, use
`mise run review` (below) instead of starting the preview yourself: it stops
the preview it starts, including on failure or interruption.

`tools/preview/` answers the read API with fixtures for every view, including
repository health states, several execution points, verified and unverified
results, rule versions, very long texts and markup.
A running preview loads the fixtures and review cases again after a file in
`tools/preview/` changes; a change to the frontend needs a new build.
The preview, its fixtures and the frontend tests share one fixed clock. The
[fixture note](tools/preview/fixtures/README.md) says what a new case needs.
Open `/preview/charts` to see the shared chart components (time series, ranked bars, share bar,
sparkline and interval timeline) with typical, empty and dense data.
The report fixtures count days from the clock's today: the history of their repositories begins 30 days
ago, and their policy scope holds more violations than a report's timeline and table show.
On the Overview and Local checks they answer for the overview variant the page shows: today
follows from its entries, and an earlier day is seeded but derives its state the same way.
Open `/preview/review` to see every fixture view in light and dark at widths of
1440, 1024, 640 and 320 CSS pixels. The measurements table reports how many
entries fit in the initial 900-pixel viewport, header and toolbar heights,
how many rendered entries have wrapped text, how far the page itself scrolls
sideways (Page overflow), the largest sideways scroll of a region inside it,
such as a wide table (Table scroll), and the area in square pixels that tiles sharing
a row leave empty below and inside them (Empty beside tiles). Each view lists the entries
it counts. The sheet measures a frame only after every read of its view has
finished and rendered; a frame whose reads do not finish in time is listed as
failed with the name of its case. It then measures until two measurements two
animation frames apart agree, so the numbers do not depend on how busy the
browser is; a frame whose layout does not settle is listed as failed instead.
The sheet
releases each measurement frame when it finishes. Keep the review tab in the
foreground while it measures: a browser that backgrounds the tab renders no
animation frames, and those frames fail.
Parameters measure a subset, for example
`/preview/review?view=Repository&view=Releases` or
`/preview/review?case=Rules&width=320&theme=light`. A `view=` name selects the
case of that name and every fixture case of the view of that name, a `case=`
name exactly one case, both as listed in `/preview/review-cases.json`.
`width=` and `theme=` limit the frames of the selected cases. An unknown name,
width or theme stops the sheet with the valid values. Without parameters the
sheet measures everything.
When the batch is complete, the page sets `data-review-ready="true"` on `<html>` and
fills `<script type="application/json" id="measurements-json">` with every
measured number: one entry per view, width and theme with the table metrics,
the height of the whole page and of the page header (the headline row of a
view, else its heading), the rows that several tiles share with the headings and the empty area of each, the width of each data table column, how many columns are narrower
than their minimum, how many cells show text past their own left or right edge and its tallest
row, how many of
its column dividers do not answer a pointer on both sides, how many of its
body rows have content outside the row or content pushed down by a taller
neighbour cell, the rendered values a line break splits between a number and
its word, a name and its version, inside a date or inside the digits of a
number, the failed frame count and the console message counts. Its `failures` list names only the
entries that need a look, each with view, width, theme and reason: a failed
frame, a page that scrolls sideways, a page header that collapsed or grew past its limit,
table columns narrower than their minimum, cells with text past their edge, unreachable dividers, table rows whose content leaves the row or sits below the top of its cell, values split across lines, an unexpected console message. A run without problems has an empty
list. Wait once for the marker, then read `failures` first and the rest of the
JSON only when needed.

`mise run review` does all of this in one command and needs no tab in the
foreground: it builds the preview, starts it on a free port in its own process
group, runs the sheet in a headless browser, prints the JSON to stdout and
stops what it started, also on failure or interruption. It needs no installed
browser: the locked `playwright-core` version names a headless Chromium, which
the task downloads into `.cache/ms-playwright` when it is missing. On Linux the
system libraries of Chromium must be present. Names select views, `--case`,
`--width` and `--theme` work like the parameters of the same name:

```sh
mise run review -- Repository Releases
mise run review -- --case Rules --width 320 --theme light
```

With `--base REF` the task also measures that revision and prints
`differences` ahead of the `before` and `after` runs: per view, width and theme
the metrics that changed, each with its value before and after, and the frames
that only one of the two runs has (`added`, `removed`):

```sh
mise run review -- --base HEAD~1 Repository
```

It builds the revision from a `git archive` export in a temporary directory,
which it removes again, with the installed `frontend/node_modules` and with the
sheet of the working tree, so that both runs measure the same way. A selected name the revision
does not have yet measures nothing there. Each run waits at most
`REVIEW_BUDGET_MS` (default 600,000) milliseconds and ends with the sheet's
message when the sheet stops. Two runs of one build print the same JSON, and a
subset prints the same numbers as a full run for its cases. Select a width and
theme under a case to reopen its preview in a scrollable frame. The 640-pixel width
represents 200% zoom in a 1280-pixel window. Compare in the same browser with
the same settings and fixture data.

The same manifest includes the detail routes and fixed empty, error, long-value
and volume fixtures. The consistency inventory samples 1440 and 320 CSS pixels
in both themes, with up to 20 rows spread across the rendered entries of each
320-pixel light volume frame. It groups
outcomes, classifications and object references by
their computed styling, lists visible time and version formats, and probes
controls with focus and hover to find popups that repeat visible text. Expand
an inventory group to see examples and counts for each view. The sheet lists
expected fixture errors separately from unexpected console messages.

Open `/?preview=volume` (or `/evidence`, `/evidence?tab=releases` and `/evidence?tab=deployments` with the
same parameter) to review the volume scenario. A seeded generator builds
1,000 repositories, 20,000 attestations, their releases, deployments across
several targets and completed Rule Sets in memory on the first request. Most
repositories are current, a few fail and some are overdue, never integrated,
unknown or unmanaged. The same seed gives identical responses, and nothing is
committed. The generated lists page exactly as the read contracts define, so
endless scrolling and the loops over every page run for real. Other parameters
are optional: `seed` (default 1), `repositories` (1 to 5,000, default 1,000),
`attestations` (0 to 100,000, default 20,000) and `delay`, the milliseconds
every response waits (0 to 5,000), which makes sequential page reads visible.
Views without generated data, such as rules, keep their hand-written fixtures.

The preview is a developer tool and is not part of the executable.

The executable serves the content-hashed bundles from `/assets/` and the Vite
sign-in page from `/sign-in`. Signed-in viewers get the application shell on
page routes, including direct links to individual attestations. A viewer without
a live session is sent to sign-in and returns to the requested page afterwards
(same-origin pages only). The commit page `/commits/detail` and the rule page
`/rules/detail` are stable link targets for other components. The browser
handles navigation and shows a page-not-found view for unknown page addresses.
The application shell and sign-in page share the
[Please Behave visual identity](https://github.com/please-behave/why/blob/main/brand/README.md)
and follow the browser's color scheme until the viewer picks the light or dark
theme with the button in the navigation. The choice is kept in the browser's
local storage.
Every table shows a divider on every boundary between two columns; dragging it
or using the arrow keys moves that boundary. A column declares a default share
of the table width, whether its text truncates or wraps and what it holds
(`holds`: a date, a number, a status or an identifier), and a table has a
required `name`. The proportions are kept in the browser's local storage under
`cockpit-columns-` followed by that name; tables with the same columns share one
name. Narrow tables keep their proportions down to the minimum the table derives
for each column and then scroll horizontally inside their region, with the first
column kept in view.

## Run locally

Register a [GitHub OAuth app](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)
and set its callback to the Cockpit HTTPS URL followed by `/sign-in/callback`.
Serve the Cockpit over HTTPS through a reverse proxy for browser sign-in.

| Required setting | Value |
| --- | --- |
| `COCKPIT_LEDGER_URL` | The ledger's HTTP or HTTPS origin, for example `http://127.0.0.1:8081`. |
| `COCKPIT_GITHUB_CLIENT_ID` | The GitHub OAuth app's client ID. |
| `COCKPIT_GITHUB_CLIENT_SECRET` | The GitHub OAuth app's client secret. |
| `COCKPIT_GITHUB_CALLBACK_URL` | The registered HTTPS callback URL, for example `https://cockpit.example.com/sign-in/callback`. |
| `COCKPIT_COOKIE_KEY` | 64 random bytes encoded as 128 hex digits. Generate it with `openssl rand -hex 64` and give every instance of the deployment the same key. |

After setup, set those variables in the process environment before running:

```sh
mise exec -- cargo run --locked
```

Set `COCKPIT_MCP_ENABLED` to `true` to offer agents the MCP endpoint `/mcp`; it
is `false` by default, and any other value stops the start. An agent signs its
user in with the fixed client ID `please-behave-agent`. The endpoint offers two
read-only tools: `list_findings` lists the repositories that are to fix or not
checked, and `explain_repository` tells what is known about one of them
([MCP API](why/contracts/mcp/api.yaml)). The reverse proxy must keep the host of
the callback URL in `Host`.

Set `COCKPIT_BIND_ADDR` to an IP address and port to override
`127.0.0.1:8080`. The container image sets it to `0.0.0.0:8080` and exposes
port 8080. An empty optional variable counts as unset, so an empty
`COCKPIT_BIND_ADDR` listens on `127.0.0.1:8080` in the container as well.

Open `/sign-in` to sign in with GitHub. See the
[Cockpit guide](https://github.com/please-behave/docs/blob/main/src/cockpit.md)
for the overview and evidence views.

Browser clients can use the [session-protected JSON read API](why/contracts/browser/session.md).

Each instance keeps the repository overview, the policy summaries and the Rule
Set compliance reads for 60 seconds and the report reads for 15 minutes in its
memory, per viewer and within 64 MiB, and stores nothing
(DEC-0032). A viewer's write or sign-out and the Refresh control of a page read
the ledger again; plan memory for the bound and expect instances behind a load
balancer to answer from their own memory.

`GET /healthz` checks liveness. `GET /readyz` confirms the service has loaded
valid configuration and stays available during ledger outages. The Cockpit starts
without the ledger: it asks the ledger's `/readyz` once after the start and logs a
warning with the reason `ledger_unreachable` or `ledger_not_ready` when it is not
ready. Open pages read again at the viewer's refresh interval and recover by
themselves; signing in needs the ledger and answers with 503 until it is back.
Startup errors
and service logs are written as JSON to stderr. Set `COCKPIT_LOG` to a
[tracing filter directive](https://docs.rs/tracing-subscriber/latest/tracing_subscriber/filter/struct.EnvFilter.html#directives)
to change the log level; it defaults to `info`, and an unparsable value stops the start.
The reason for a failed start is logged whatever the filter says.

On SIGTERM or Ctrl+C the Cockpit accepts no new connections, finishes running
requests for at most ten seconds and exits successfully.

The image contains no shell, so the binary checks itself: `cockpit healthcheck`
requests `/readyz` of the instance in the same container and exits with 0 on a
success status and with 1 otherwise, with one line on standard error that says
why. It waits at most two seconds and reads only `COCKPIT_BIND_ADDR`: it
connects to the loopback address of that address family at its port, so the
instance has to listen on loopback or on all interfaces. The image declares no
`HEALTHCHECK`; the setup that runs the container decides whether and how often to
call the command, for example in Compose:

```yaml
services:
  cockpit:
    image: ghcr.io/please-behave/cockpit:<version>
    healthcheck:
      test: ["CMD", "/usr/local/bin/cockpit", "healthcheck"]
      interval: 10s
      timeout: 5s
```
