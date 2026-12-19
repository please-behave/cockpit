import { html, nothing, type TemplateResult } from 'lit'
import type {
  ComplianceReport,
  PolicyOutcome,
  ReportDay,
  RepositoryOverviewEntry,
} from '../api/client'
import type { ChartTone, RankedItem, Series } from '../charts'
import '../components/pb-ranked-bars'
import '../components/pb-time-series'
import { stateLabels } from '../repository-health'
import { reportDateMarkup } from '../components/pb-date'
import {
  countLabel,
  reportDateText,
  reportOutcomeLabels,
} from './report-format'
import type { Period } from './report-request'
import { policiesPath } from './router'

/** Outcomes in the order of the stack, exceptions on top of the healthy base. */
const outcomeTones: [PolicyOutcome, ChartTone][] = [
  ['met', 'passed'],
  ['waived', 'allowed'],
  ['no_evidence', 'not-run'],
  ['outdated', 'warning'],
  ['missing', 'error'],
  ['failing', 'failed'],
]

const stateTones: [RepositoryOverviewEntry['state'], ChartTone][] = [
  ['current', 'passed'],
  ['pending', 'allowed'],
  ['unknown', 'not-run'],
  ['never_integrated', 'error'],
  ['overdue', 'failed'],
]

const withoutHistoryLabel = 'No history'

function outcomeSeries(days: readonly ReportDay[]): Series[] {
  return outcomeTones.map(([outcome, tone]) => ({
    key: outcome,
    label: reportOutcomeLabels[outcome],
    tone,
    values: days.map((day) => day.outcomes[outcome]),
  }))
}

/** Repository states per day, with the repositories without history as a series of their own, so each day adds up to the visible repositories. */
function statusSeries(days: readonly ReportDay[]): Series[] {
  return [
    {
      key: 'without_history',
      label: withoutHistoryLabel,
      tone: 'neutral',
      values: days.map((day) => day.without_history),
    },
    ...stateTones.map(([state, tone]) => ({
      key: state,
      label: stateLabels[state],
      tone,
      values: days.map((day) => day.statuses[state]),
    })),
  ]
}

/** The days on which no visible repository of the scope had history yet, as a range from the first such day. */
function daysWithoutHistory(report: ComplianceReport) {
  const empty = report.days.filter(
    (day) => day.without_history === report.repositories,
  )
  const partial = report.days.filter(
    (day) =>
      day.without_history > 0 && day.without_history < report.repositories,
  )
  return { empty, partial }
}

/** States which days of the period have no history, as the ledger never reconstructs it (why:DEC-0048). */
function historyStatement(report: ComplianceReport) {
  if (report.repositories === 0) {
    return nothing
  }
  const { empty, partial } = daysWithoutHistory(report)
  const first = empty[0]
  const last = empty.at(-1)
  let statement: TemplateResult | typeof nothing = nothing
  if (empty.length === report.days.length) {
    statement = html`The history of the repositories in scope begins after this period: every day is without history.`
  } else if (first && last) {
    statement = html`No repository in scope has history from ${reportDateMarkup(first.date)} to ${reportDateMarkup(last.date)}
      (${countLabel(empty.length, 'day', 'days')} of the period).`
  }
  const partialNote =
    partial.length > 0
      ? html` On ${countLabel(partial.length, 'further day', 'further days')}, some repositories have no history yet; the charts count them as ${withoutHistoryLabel}.`
      : nothing
  if (statement === nothing && partialNote === nothing) {
    return nothing
  }
  return html`<p class="history">${statement}${partialNote}</p>`
}

function ownerRanking(report: ComplianceReport): RankedItem[] {
  return report.owners.map((owner) => ({
    key: `${owner.platform} ${owner.host} ${owner.owner}`,
    label: `${owner.host}/${owner.owner}`,
    href: policiesPath(owner, true),
    value: owner.days.at(-1)?.outcomes.failing ?? 0,
    tone: 'failed',
  }))
}

export function complianceContent(report: ComplianceReport, period: Period) {
  const { from, to } = period
  return html`
    ${historyStatement(report)}
    <pb-time-series class="chart" .heading=${'How did the outcomes of the required Rule Sets change?'}
      .start=${from} .end=${to} stacked .series=${outcomeSeries(report.days)}
      .valueLabel=${'Rule Sets'}></pb-time-series>
    <pb-time-series class="chart" .heading=${'How did the status of the repositories change?'}
      .start=${from} .end=${to} stacked .series=${statusSeries(report.days)}
      .valueLabel=${'Repositories'}></pb-time-series>
    <pb-ranked-bars class="chart" .heading=${`Which owners had failing Rule Sets on ${reportDateText(to)}?`}
      .items=${ownerRanking(report)} .labelHeading=${'Owner'}
      .valueHeading=${'Failing Rule Sets'}></pb-ranked-bars>
  `
}
