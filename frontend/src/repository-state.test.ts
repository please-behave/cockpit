// @verifies REQ-0065.
import { expect, test } from 'vitest'
import { fixtureTargets, respond } from '../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from './api/client'
import {
  reasonStates,
  repositoryState,
  repositoryStates,
  stateCounts,
  unmetSentence,
  type StateVerdict,
} from './repository-state'

const overview = respond(
  `${fixtureTargets.repositoryOverview}?include_archived=true`,
)!.body as RepositoryOverview
const capped = respond(
  `${fixtureTargets.repositoryOverview}?preview=dashboard-capped&include_archived=true`,
)!.body as RepositoryOverview
const named = (name: string) =>
  capped.repositories.find(({ repository }) => repository.endsWith(`/${name}`))!
const inOrder = named('return-navigation')
const now = new Date('2026-12-18T12:00:00Z')
const since = '2026-12-15T12:00:00Z'
const note = 'Not part of the release process'

const setReason = (
  set: string,
  outcome: 'missing' | 'outdated' | 'failing' | 'no_evidence' | 'waived',
) => ({ set: { source: 's', path: `sets/${set}`, id: set }, outcome })

type Conditions = NonNullable<RepositoryOverviewEntry['conditions']>
type Condition = Conditions['full']

const inOrderCondition: Condition = {
  state: 'in_order',
  reason: null,
  since: null,
}

/** An entry whose other fields are those of a repository in order, so that only its conditions say otherwise. */
function entry(
  condition: Condition,
  changes: Partial<RepositoryOverviewEntry> = {},
): RepositoryOverviewEntry {
  return {
    ...inOrder,
    monitoring: 'full',
    monitoring_note: null,
    policy: null,
    conditions: {
      full: condition,
      lenient: inOrderCondition,
      ignored: { state: 'exempt', reason: 'ignored', since: null },
    },
    ...changes,
  }
}

const unmet: Partial<RepositoryOverviewEntry> = {
  policy: {
    outcome: 'outdated',
    reasons: [
      setReason('licensing', 'waived'),
      setReason('security', 'outdated'),
      setReason('release', 'failing'),
      setReason('docs', 'missing'),
    ],
  },
}
const overdue = (heads: number): Partial<RepositoryOverviewEntry> => ({
  pending_age_seconds: 3 * 3600 + 59,
  observed_heads_since_evidence: heads,
})

const rows: [
  string,
  Condition,
  Partial<RepositoryOverviewEntry>,
  StateVerdict,
][] = [
  [
    'ignored with a note',
    { state: 'exempt', reason: 'ignored', since: null },
    { monitoring_note: note },
    { state: 'exempt', reason: 'ignored', sentence: `Ignored: ${note}` },
  ],
  [
    'ignored without a note',
    { state: 'exempt', reason: 'ignored', since: null },
    {},
    { state: 'exempt', reason: 'ignored', sentence: 'Ignored' },
  ],
  [
    'unmet requirement',
    { state: 'to_fix', reason: 'requirement', since },
    unmet,
    {
      state: 'to-fix',
      reason: 'requirement',
      sentence: 'security: version too old and 2 more',
      since,
    },
  ],
  [
    'failed CI run',
    { state: 'to_fix', reason: 'ci_failed', since },
    {},
    {
      state: 'to-fix',
      reason: 'ci-failed',
      sentence: 'The latest CI run failed',
      since,
    },
  ],
  [
    'CI run with an error',
    { state: 'to_fix', reason: 'ci_error', since },
    {},
    {
      state: 'to-fix',
      reason: 'ci-error',
      sentence: 'The latest CI run ended with an error',
      since,
    },
  ],
  [
    'never set up',
    { state: 'not_checked', reason: 'never', since },
    {},
    { state: 'not-checked', reason: 'never', sentence: 'Never set up', since },
  ],
  [
    'no commit observed',
    { state: 'not_checked', reason: 'no_commit', since },
    {},
    {
      state: 'not-checked',
      reason: 'no-commit',
      sentence: 'No commit observed yet',
      since,
    },
  ],
  [
    'list out of date',
    { state: 'not_checked', reason: 'not_synced', since },
    {},
    {
      state: 'not-checked',
      reason: 'not-synced',
      sentence: 'The repository list is out of date',
      since,
    },
  ],
  [
    'unchecked',
    { state: 'not_checked', reason: 'unchecked', since },
    overdue(1),
    {
      state: 'not-checked',
      reason: 'unchecked',
      sentence: 'Latest commit not checked for 3 hours',
      since,
    },
  ],
  [
    'unchecked with more commits than the latest one seen',
    { state: 'not_checked', reason: 'unchecked', since },
    overdue(3),
    {
      state: 'not-checked',
      reason: 'unchecked',
      sentence:
        'Latest commit not checked for 3 hours (at least 3 newer commits)',
      since,
    },
  ],
  ['in order', inOrderCondition, {}, { state: 'in-order' }],
]

const plain = (verdict?: StateVerdict) =>
  verdict && {
    ...verdict,
    ...(verdict.sentence
      ? { sentence: verdict.sentence.replaceAll('\u00a0', ' ') }
      : {}),
  }

// @verifies REQ-0065.
test.each(rows)(
  'words the condition: %s',
  (_, condition, changes, expected) => {
    expect(plain(repositoryState(entry(condition, changes), now))).toEqual(
      expected,
    )
  },
)

test('has a row for every reason', () => {
  expect(new Set(rows.flatMap(([, , , { reason }]) => reason ?? []))).toEqual(
    new Set(Object.keys(reasonStates)),
  )
})

test('gives every reason the state it belongs to', () => {
  for (const [, , , verdict] of rows) {
    if (verdict.reason) {
      expect(reasonStates[verdict.reason]).toBe(verdict.state)
    }
  }
})

test('shows no since where the condition carries none', () => {
  expect(
    repositoryState(
      entry({ state: 'to_fix', reason: 'ci_failed', since: null }),
      now,
    ),
  ).not.toHaveProperty('since')
})

// @verifies REQ-0065.
test('takes the condition of the monitoring mode, its own or another one', () => {
  const failed = entry(
    { state: 'to_fix', reason: 'ci_failed', since },
    { monitoring: 'ignored', monitoring_note: note },
  )
  expect(repositoryState(failed, now)?.reason).toBe('ignored')
  expect(repositoryState(failed, now, 'full')?.reason).toBe('ci-failed')
  expect(repositoryState(failed, now, 'lenient')).toEqual({ state: 'in-order' })
})

test('gives no state to an entry without conditions, whatever its other fields', () => {
  const { conditions: _, ...older } = entry(inOrderCondition, {
    latest_check: { ...inOrder.latest_check!, overall: 'FAIL' },
  })
  expect(repositoryState(older, now)).toBeUndefined()
})

test('gives an archived repository no state', () => {
  expect(
    repositoryState(entry(inOrderCondition, { archived: true }), now),
  ).toBeUndefined()
})

test.each([overview, capped])(
  'counts every repository that is not archived exactly once',
  (fixture) => {
    const counts = stateCounts(fixture.repositories)
    const current = fixture.repositories.filter(({ archived }) => !archived)
    expect(Object.keys(counts)).toEqual([...repositoryStates])
    expect(Object.values(counts).reduce((sum, count) => sum + count)).toBe(
      current.length,
    )
    for (const state of repositoryStates) {
      expect(counts[state]).toBe(
        current.filter((item) => repositoryState(item)?.state === state).length,
      )
    }
  },
)

test('the fixtures cover every reason key', () => {
  const reasons = new Set(
    [...overview.repositories, ...capped.repositories].map(
      (item) => repositoryState(item)?.reason,
    ),
  )
  for (const key of Object.keys(reasonStates)) {
    expect(reasons).toContain(key)
  }
  expect(repositoryState(named('no-records'))?.state).toBe('not-checked')
})

test('names every Rule Set that is not met, those with the same outcome together', () => {
  expect(
    unmetSentence(
      entry(inOrderCondition, {
        policy: {
          outcome: 'no_evidence',
          reasons: [
            setReason('docs', 'no_evidence'),
            setReason('security', 'outdated'),
            setReason('licensing', 'outdated'),
            setReason('release', 'failing'),
            setReason('privacy', 'waived'),
          ],
        },
      }),
    ),
  ).toBe('security, licensing: version too old; release: not passed in full')
})
