import { html, nothing, type TemplateResult } from 'lit'
import type { RuleSetVersionsReport } from '../api/client'
import type { Series } from '../charts'
import { reportDateMarkup } from '../components/pb-date'
import '../components/pb-error-state'
import '../components/pb-time-series'
import type { ReadState } from '../keyed-read'
import { counted } from '../line-breaks'
import { compareVersions } from '../version-order'
import { shareOf } from './rule-set-requirement'

type Version = RuleSetVersionsReport['versions'][number]

/** How many of the newest versions the chart tells apart; the older ones are summed. */
const toldApart = 2

/** The newest version solid in the neutral tone, the second newest hatched in the Rule Set token: no version is an outcome. */
const looks = [
  { tone: 'neutral' },
  { tone: 'rule-set', pattern: 'hatched' },
] as const

const usedOn = (version: Version, index: number) =>
  version.days[index]?.repositories ?? 0

/** The two newest versions as a series each and the rest summed as older; the versions come newest first. */
function versionSeries(newestFirst: readonly Version[]): Series[] {
  const newest = newestFirst.slice(0, toldApart)
  const older = newestFirst.slice(toldApart)
  const days = newestFirst[0]?.days ?? []
  return [
    ...newest.map((version, position) => ({
      key: version.version,
      label: `Version ${version.version}`,
      ...(looks[position] ?? looks[0]),
      values: days.map((_, index) => usedOn(version, index)),
    })),
    ...(older.length > 0
      ? [
          {
            key: 'older',
            label: 'Older versions',
            tone: 'muted' as const,
            pattern: 'dotted' as const,
            values: days.map((_, index) =>
              older.reduce((sum, version) => sum + usedOn(version, index), 0),
            ),
          },
        ]
      : []),
  ]
}

/** The newest version's share of the repositories that use the Rule Set today, and since when it was seen. */
function newestSentence(newest: Version, usingToday: number) {
  const today = newest.days.at(-1)?.repositories ?? 0
  let share = `${today}\u00a0of the ${counted(usingToday, 'repositories')} that use this Rule Set today (${shareOf(today, usingToday)})`
  if (usingToday === 0) {
    share = 'no repository today'
  } else if (today === usingToday) {
    share =
      today === 1
        ? 'the one repository that uses this Rule Set today'
        : `all ${counted(today, 'repositories')} that use this Rule Set today`
  }
  return html`<p id="newest-version">Version ${newest.version}, the newest in use,
    is used by ${share}. It has been seen since ${reportDateMarkup(newest.first_seen)}.</p>`
}

function versionsContent(report: RuleSetVersionsReport, usingToday: number) {
  const newestFirst = [...report.versions].sort((a, b) =>
    compareVersions(b.version, a.version),
  )
  const [newest] = newestFirst
  const first = newest?.days[0]
  const last = newest?.days.at(-1)
  if (!(newest && first && last)) {
    return html`<p>No repository you can see used this Rule Set in the period.</p>`
  }
  return html`${newestSentence(newest, usingToday)}
    ${
      newestFirst.length > 1
        ? html`<pb-time-series class="chart" heading="Repositories per version"
            .start=${first.date} .end=${last.date}
            .series=${versionSeries(newestFirst)}
            .valueLabel=${'Repositories'}></pb-time-series>`
        : nothing
    }
    <p class="muted">A repository counts for a version on every day from the
      first to the last CI run that bound it, so one that stopped and later
      resumed a version counts throughout, and one that moved counts for both
      versions on that day.</p>`
}

/** Versions in use: the repositories per version and day of the page's period. */
export function versionsInUseBlock(
  state: ReadState<RuleSetVersionsReport>,
  usingToday: number,
  retry: () => void,
) {
  let body: TemplateResult
  if (state.kind === 'failed') {
    body = html`<pb-error-state heading="Versions unavailable"
      message="Cockpit could not load which versions of this Rule Set were in use." retryable
      @retry=${retry}></pb-error-state>`
  } else if (state.kind === 'loaded') {
    body = versionsContent(state.value, usingToday)
  } else {
    body = html`<p role="status">Loading the versions in use…</p>`
  }
  return html`<section aria-labelledby="versions-in-use">
    <h2 id="versions-in-use">Versions in use</h2>
    ${body}
  </section>`
}
