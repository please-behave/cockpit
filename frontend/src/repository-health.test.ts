import { render } from 'lit'
import { expect, test } from 'vitest'
import { fixtureTargets, respond } from '../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from './api/client'
import type { CalendarDate } from './components/pb-date'
import {
  healthExplanation,
  isException,
  policyChipDetail,
  policyChipValue,
  suppressedFinding,
  repositoryHealth,
  stateExplanations,
  stateLabels,
  type RepositoryHealth,
} from './repository-health'
import { fullDateIn } from '../../tools/preview/fixture-days.mjs'

/** The health the repository page shows, with a suppressed finding apart. */
const dashboardHealth = (item: RepositoryOverviewEntry) =>
  isException(item) ? 'exception' : repositoryHealth(item)

/** The policy reason of the Health detail, empty without a policy finding. */
const policyFinding = (item: RepositoryOverviewEntry) => {
  const explanation = healthExplanation(item)
  return explanation.startsWith('Policy: ') ? explanation.slice(0, -1) : ''
}
const hasPolicyFinding = (item: RepositoryOverviewEntry) =>
  policyFinding(item) !== ''

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const entry = overview.repositories.find((repository) =>
  repository.repository.endsWith('/widget'),
)!
const verdicts = ['PASS', 'FAIL', 'ERROR', null] as const satisfies readonly (
  | NonNullable<RepositoryOverviewEntry['latest_check']>['overall']
  | null
)[]

// @verifies REQ-0042. The expected health columns follow the verdict order above.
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

// @verifies REQ-0042.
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

// @verifies REQ-0042. Each reason follows the derivation in the order it decides.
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
    `${stateExplanations.overdue} Grace period step 3\u00a0of 4.`,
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

// @verifies REQ-0042. Only a lenient head that is overdue without a failing verdict is an exception.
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
    `Suppressed finding: Overdue (step ${exceptions[0]!.overdue_step}\u00a0of ${exceptions[0]!.overdue_steps}).`,
  )
})

const policyEntry = (name: string) =>
  overview.repositories.find(({ repository }) =>
    repository.endsWith(`/policy-${name}`),
  )!

// @verifies REQ-0042. A policy outcome other than met is a finding that no monitoring mode suppresses.
test.each([
  ['met', 'passed', undefined],
  ['missing', 'failed', 'Policy: security missing'],
  ['outdated', 'failed', 'Policy: security outdated and 1\u00a0more'],
  ['failing', 'failed', 'Policy: baseline failing'],
  ['no-evidence', 'failed', 'Policy: security no evidence'],
] as const)('counts the %s policy outcome as %s', (name, expected, finding) => {
  // A current head leaves the policy summary as the only possible finding.
  const policy = { ...policyEntry(name), state: 'current' as const }
  expect(repositoryHealth(policy)).toBe(expected)
  expect(dashboardHealth(policy)).toBe(expected)
  expect(hasPolicyFinding(policy)).toBe(finding !== undefined)
  expect(policyFinding(policy)).toBe(finding ?? '')
})

// @verifies REQ-0042. A waived Rule Set is no finding, but another unmet set still is.
test('counts a waived policy outcome as no finding', () => {
  const waived = policyEntry('waived')
  expect(waived.policy?.reasons.map(({ outcome }) => outcome)).toEqual([
    'waived',
    'waived',
  ])
  expect(repositoryHealth(waived)).toBe('passed')
  expect(dashboardHealth(waived)).toBe('passed')
  expect(hasPolicyFinding(waived)).toBe(false)
  expect(policyFinding(waived)).toBe('')

  const [waiver] = waived.policy!.reasons
  const failing = {
    ...waived,
    policy: {
      outcome: 'failing' as const,
      reasons: [waiver!, { ...policyEntry('failing').policy!.reasons[0]! }],
    },
  }
  expect(hasPolicyFinding(failing)).toBe(true)
  expect(policyFinding(failing)).toBe('Policy: baseline failing')
  expect(repositoryHealth(failing)).toBe('failed')
})

test('keeps a lenient repository with a policy finding failed instead of an exception', () => {
  const lenient = policyEntry('lenient')
  expect(lenient.monitoring).toBe('lenient')
  expect(lenient.state).toBe('overdue')
  expect(isException(lenient)).toBe(false)
  expect(dashboardHealth(lenient)).toBe('failed')
  expect(
    dashboardHealth({ ...lenient, policy: { outcome: 'met', reasons: [] } }),
  ).toBe('exception')
})

test('keeps unknown health ahead of a policy finding and explains the policy reason', () => {
  const missing = policyEntry('missing')
  expect(repositoryHealth({ ...missing, state: 'unknown' })).toBe('not-run')
  expect(healthExplanation(missing)).toBe('Policy: security missing.')
  expect(
    healthExplanation({
      ...missing,
      latest_check: { ...missing.latest_check!, overall: 'FAIL' },
    }),
  ).toBe('The latest check failed or reported an error.')
})

/** The hint of REQ-0019 as the detail of the At risk chip. */
async function hinted(changed: RepositoryOverviewEntry) {
  const now = new Date()
  if (policyChipValue(changed, now) !== 'at-risk') {
    return
  }
  const host = document.createElement('div')
  document.body.append(host)
  render(policyChipDetail(changed, now), host)
  const dates = [...host.querySelectorAll<CalendarDate>('pb-date')]
  await Promise.all(dates.map((date) => date.updateComplete))
  for (const date of dates) {
    date.replaceWith(date.shadowRoot!.querySelector('time')!.textContent!)
  }
  host.remove()
  return host.textContent.slice(0, -1)
}

const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

// @verifies REQ-0042. A hint is no finding: health and the policy state stay as they are.
test.each([
  [
    'stage-soon',
    `Stage takes effect ${fullDateIn(10)}`,
    ': baseline outdated and 1\u00a0more',
  ],
  ['waiver-soon', `Waiver expires ${fullDateIn(20)}`, ': security failing'],
  ['stage-later', undefined, ''],
  ['stage-ready', undefined, ''],
  ['met', undefined, ''],
] as const)('hints at the upcoming change of %s', async (name, start, end) => {
  const fixture = overview.repositories.find(
    (repository) => repository.repository === `github.com/acme/policy-${name}`,
  )!
  const hint = await hinted(fixture)
  expect(hint).toBe(start && `${start}${end}`)
  expect(repositoryHealth(fixture)).toBe('passed')
  expect(hasPolicyFinding(fixture)).toBe(false)
})

// @verifies REQ-0042. The window covers 30\u00a0days after today, UTC.
test.each([
  [-1, false],
  [0, true],
  [30, true],
  [31, false],
] as const)('hints at a change %i days ahead: %s', async (days, isHinted) => {
  const next = {
    date: inDays(days),
    outcome: 'missing' as const,
    reasons: [
      {
        set: { source: 'source', path: 'sets/security', id: 'security' },
        outcome: 'missing' as const,
      },
    ],
  }
  expect(
    (await hinted({ ...entry, policy: null, policy_next: next })) !== undefined,
  ).toBe(isHinted)
})

// @verifies REQ-0042. A waived set is no reason and a waived outcome is no hint.
test('hints at no change that is waived or lists no unmet set', async () => {
  const next = {
    date: inDays(5),
    outcome: 'waived' as const,
    reasons: [],
  }
  expect(await hinted({ ...entry, policy_next: next })).toBeUndefined()
  expect(
    await hinted({ ...entry, policy_next: { ...next, outcome: 'missing' } }),
  ).toBeUndefined()
  expect(await hinted({ ...entry, policy_next: null })).toBeUndefined()
})

const unmet = {
  set: { source: 'source', path: 'sets/security', id: 'security' },
  outcome: 'missing' as const,
}
const waivedReason = {
  set: { source: 'source', path: 'sets/privacy', id: 'privacy' },
  outcome: 'waived' as const,
  expires: inDays(5),
}
const upcoming = {
  date: inDays(5),
  outcome: 'missing' as const,
  reasons: [unmet],
}

// @verifies REQ-0042. First match wins: Not met, At risk, Waived, Met, None.
test.each([
  [
    'not-met over at-risk',
    { policy: { outcome: 'missing', reasons: [unmet] }, policy_next: upcoming },
    'not-met',
  ],
  [
    'at-risk over waived',
    {
      policy: { outcome: 'waived', reasons: [waivedReason] },
      policy_next: upcoming,
    },
    'at-risk',
  ],
  [
    'an expiring waiver the repository is not ready for',
    {
      policy: { outcome: 'waived', reasons: [waivedReason] },
      policy_next: { ...upcoming, date: waivedReason.expires },
    },
    'at-risk',
  ],
  [
    'waived over met',
    {
      policy: { outcome: 'waived', reasons: [waivedReason] },
      policy_next: null,
    },
    'waived',
  ],
  [
    'met',
    { policy: { outcome: 'met', reasons: [] }, policy_next: null },
    'met',
  ],
  [
    'none without a stage in force',
    { policy: null, policy_next: null },
    'none',
  ],
  [
    'none for a stage beyond the window',
    { policy: null, policy_next: { ...upcoming, date: inDays(45) } },
    'none',
  ],
  [
    'at-risk for a first stage within the window',
    { policy: null, policy_next: upcoming },
    'at-risk',
  ],
] as const)('derives the Policy chip value: %s', (_, change, value) => {
  const changed = { ...entry, ...change } as RepositoryOverviewEntry
  expect(policyChipValue(changed, new Date())).toBe(value)
  expect(policyChipDetail(changed, new Date())).not.toBe('')
})

// @verifies REQ-0042. The chip changes no health.
test('leaves the health of an at-risk repository as it is', () => {
  const changed = { ...entry, policy: null, policy_next: upcoming }
  expect(policyChipValue(changed, new Date())).toBe('at-risk')
  expect(repositoryHealth(changed)).toBe(
    repositoryHealth({ ...changed, policy_next: null }),
  )
})
