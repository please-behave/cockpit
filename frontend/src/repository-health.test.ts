import { render } from 'lit'
import { expect, test } from 'vitest'
import { fixtureTargets, respond } from '../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from './api/client'
import type { CalendarDate } from './components/pb-date'
import { stateLabels, upcomingChangeHint } from './repository-health'
import { fullDateIn } from '../../tools/preview/fixture-days.mjs'

const overview = respond(fixtureTargets.repositoryOverview)!
  .body as RepositoryOverview
const entry = overview.repositories.find((repository) =>
  repository.repository.endsWith('/widget'),
)!

test('labels every repository state', () => {
  expect(stateLabels).toEqual({
    unknown: 'Unknown',
    never_integrated: 'Never integrated',
    current: 'Current',
    pending: 'Pending',
    overdue: 'Overdue',
  })
})

// @verifies REQ-0042. A requirement not met now takes precedence over the hint.
test('hints at no change while a requirement is not met', async () => {
  const next = {
    date: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10),
    outcome: 'missing' as const,
    reasons: [
      {
        set: { source: 'source', path: 'sets/security', id: 'security' },
        outcome: 'missing' as const,
      },
    ],
  }
  const changed = { ...entry, policy_next: next }
  expect(await hinted({ ...changed, policy: null })).toBeDefined()
  expect(
    await hinted({
      ...changed,
      policy: { outcome: 'missing', reasons: next.reasons },
    }),
  ).toBeUndefined()
})

/** The hint at an upcoming change, as the repository page states it. */
async function hinted(changed: RepositoryOverviewEntry) {
  const sentence = upcomingChangeHint(changed, new Date())
  if (sentence === undefined) {
    return
  }
  const host = document.createElement('div')
  document.body.append(host)
  render(sentence, host)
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

// @verifies REQ-0042.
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
