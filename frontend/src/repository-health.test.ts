import { expect, test } from 'vitest'
import { fixtureTargets, respond } from '../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from './api/client'
import {
  dashboardHealth,
  healthExplanation,
  isException,
  suppressedFinding,
  repositoryHealth,
  stateExplanations,
  stateLabels,
  type RepositoryHealth,
} from './repository-health'

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const entry = overview.repositories.find((repository) =>
  repository.repository.endsWith('/widget'),
)!
const verdicts = ['PASS', 'FAIL', 'ERROR', null] as const satisfies readonly (
  | NonNullable<RepositoryOverviewEntry['latest_check']>['overall']
  | null
)[]

// @verifies REQ-0019. The expected health columns follow the verdict order above.
const healthCases = [
  ['unknown', null, 'not-run', 'not-run', 'not-run', 'not-run'],
  ['never_integrated', null, 'failed', 'failed', 'failed', 'failed'],
  ['current', null, 'passed', 'failed', 'failed', 'passed'],
  ['pending', null, 'passed', 'failed', 'failed', 'passed'],
  ['overdue', 3, 'warning', 'failed', 'failed', 'warning'],
  ['overdue', 4, 'failed', 'failed', 'failed', 'failed'],
] as const satisfies readonly [
  RepositoryOverviewEntry['state'],
  number | null,
  RepositoryHealth,
  RepositoryHealth,
  RepositoryHealth,
  RepositoryHealth,
][]

test.each(
  healthCases.flatMap(([state, step, ...health]) =>
    verdicts.map((verdict, index) => ({
      state,
      step,
      verdict,
      expected: health[index],
    })),
  ),
)(
  'maps $state at step $step with verdict $verdict to $expected',
  ({ state, step, verdict, expected }) => {
    expect(
      repositoryHealth({
        ...entry,
        state,
        overdue_step: step,
        overdue_steps: step === null ? null : 4,
        latest_check:
          verdict === null
            ? null
            : { ...entry.latest_check!, overall: verdict },
      }),
    ).toBe(expected)
  },
)

test('labels every repository state', () => {
  expect(stateLabels).toEqual({
    unknown: 'Unknown',
    never_integrated: 'Never integrated',
    current: 'Current',
    pending: 'Pending',
    overdue: 'Overdue',
  })
})

// @verifies REQ-0019.
test.each([
  ['unknown', 'not-run'],
  ['never_integrated', 'failed'],
  ['current', 'passed'],
  ['pending', 'passed'],
  ['overdue', 'exception'],
] as const)(
  'does not count a lenient %s repository without a verdict as a finding beyond %s',
  (state, expected) => {
    const lenient = {
      ...entry,
      monitoring: 'lenient',
      state,
      overdue_step: 4,
      overdue_steps: 4,
      latest_check: null,
    } as RepositoryOverviewEntry
    expect(dashboardHealth(lenient)).toBe(expected)
    expect(dashboardHealth({ ...lenient, monitoring: 'full' })).toBe(
      repositoryHealth(lenient),
    )
  },
)

test('keeps a reported failure of a lenient overdue repository a finding', () => {
  expect(
    dashboardHealth({
      ...entry,
      monitoring: 'lenient',
      state: 'overdue',
      latest_check: { ...entry.latest_check!, overall: 'FAIL' },
    }),
  ).toBe('failed')
})

// @verifies REQ-0042. Each reason follows the derivation of REQ-0019 in the order it decides.
test.each([
  ['unknown', null, 'PASS', stateExplanations.unknown],
  ['never_integrated', null, null, stateExplanations.never_integrated],
  ['never_integrated', null, 'FAIL', stateExplanations.never_integrated],
  ['current', null, 'PASS', 'The latest check passed.'],
  ['current', null, 'FAIL', 'The latest check failed or reported an error.'],
  ['current', null, 'ERROR', 'The latest check failed or reported an error.'],
  ['pending', null, 'PASS', stateExplanations.pending],
  [
    'overdue',
    3,
    'PASS',
    `${stateExplanations.overdue} Grace period step 3 of 4.`,
  ],
  [
    'overdue',
    4,
    'PASS',
    `${stateExplanations.overdue} This is the last grace period step.`,
  ],
  ['overdue', 4, 'FAIL', 'The latest check failed or reported an error.'],
] as const)(
  'explains health for %s at step %s with verdict %s',
  (state, step, verdict, expected) => {
    expect(
      healthExplanation({
        ...entry,
        state,
        overdue_step: step,
        overdue_steps: step === null ? null : 4,
        latest_check:
          verdict === null
            ? null
            : { ...entry.latest_check!, overall: verdict },
      }),
    ).toBe(expected)
  },
)

// @verifies REQ-0019. Only a lenient head that is overdue without a failing verdict is an exception.
test('counts only a lenient overdue head without a failing verdict as an exception', () => {
  const capped = respond(
    `${fixtureTargets.repositoryOverview}?preview=dashboard-capped`,
  )!.body as RepositoryOverview
  const health = (name: string) =>
    dashboardHealth(
      capped.repositories.find(({ repository }) =>
        repository.endsWith(`/${name}`),
      )!,
    )
  expect(health('lenient-overdue')).toBe('exception')
  expect(health('lenient-pending')).toBe('passed')
  expect(health('lenient-fail')).toBe('failed')
  expect(health('lenient-never')).toBe('failed')
  expect(health('overdue-final')).toBe('failed')
  expect(health('widget')).toBe('warning')
  const exceptions = capped.repositories.filter(isException)
  expect(exceptions.every(({ monitoring }) => monitoring === 'lenient')).toBe(
    true,
  )
  expect(suppressedFinding(exceptions[0]!)).toBe(
    `Suppressed finding: Overdue (step ${exceptions[0]!.overdue_step} of ${exceptions[0]!.overdue_steps}).`,
  )
})
