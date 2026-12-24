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

const reason = (
  set: string,
  outcome: 'missing' | 'outdated' | 'failing' | 'no_evidence' | 'waived',
) => ({ set: { source: 's', path: `sets/${set}`, id: set }, outcome })

const check = (overall: 'PASS' | 'FAIL' | 'ERROR') => ({
  ...inOrder.latest_check!,
  overall,
})

function entry(
  changes: Partial<RepositoryOverviewEntry>,
): RepositoryOverviewEntry {
  return {
    ...inOrder,
    monitoring: 'full',
    monitoring_note: null,
    policy: null,
    since,
    ...changes,
  }
}

const rows: [string, Partial<RepositoryOverviewEntry>, StateVerdict][] = [
  [
    '1 ignored',
    { monitoring: 'ignored', monitoring_note: note },
    { state: 'exempt', reason: 'ignored', sentence: `Ignored: ${note}` },
  ],
  [
    '2 unmet requirement',
    {
      policy: {
        outcome: 'outdated',
        reasons: [
          reason('licensing', 'waived'),
          reason('security', 'outdated'),
          reason('release', 'failing'),
          reason('docs', 'missing'),
        ],
      },
    },
    {
      state: 'to-fix',
      reason: 'requirement',
      sentence: 'security: version too old and 2 more',
    },
  ],
  [
    '3 failed CI run',
    { latest_check: check('FAIL') },
    {
      state: 'to-fix',
      reason: 'ci-failed',
      sentence: 'The latest CI run failed',
      since,
    },
  ],
  [
    '4 CI run with an error',
    { latest_check: check('ERROR') },
    {
      state: 'to-fix',
      reason: 'ci-error',
      sentence: 'The latest CI run ended with an error',
      since,
    },
  ],
  [
    '5 never integrated',
    {
      state: 'never_integrated',
      latest_check: null,
      policy: {
        outcome: 'no_evidence',
        reasons: [reason('security', 'no_evidence')],
      },
    },
    {
      state: 'not-checked',
      reason: 'never',
      sentence: 'Never set up',
      since,
    },
  ],
  [
    '6 unknown without a commit',
    { state: 'unknown', head: null },
    {
      state: 'not-checked',
      reason: 'no-commit',
      sentence: 'No commit observed yet',
      since,
    },
  ],
  [
    '7 unknown with a commit',
    { state: 'unknown' },
    {
      state: 'not-checked',
      reason: 'not-synced',
      sentence: 'The repository list is out of date',
      since,
    },
  ],
  [
    '8 lenient and overdue',
    { state: 'overdue', monitoring: 'lenient', monitoring_note: note },
    { state: 'in-order' },
  ],
  [
    '8 lenient and overdue, with a failed run',
    {
      state: 'overdue',
      monitoring: 'lenient',
      monitoring_note: note,
      latest_check: check('FAIL'),
    },
    {
      state: 'to-fix',
      reason: 'ci-failed',
      sentence: 'The latest CI run failed',
      since,
    },
  ],
  [
    '9 overdue',
    {
      state: 'overdue',
      pending_age_seconds: 3 * 3600 + 59,
      observed_heads_since_evidence: 1,
    },
    {
      state: 'not-checked',
      reason: 'unchecked',
      sentence: 'Latest commit not checked for 3 hours',
      since,
    },
  ],
  [
    '9 overdue, with more commits than the latest one seen',
    {
      state: 'overdue',
      pending_age_seconds: 3 * 3600 + 59,
      observed_heads_since_evidence: 3,
    },
    {
      state: 'not-checked',
      reason: 'unchecked',
      sentence:
        'Latest commit not checked for 3 hours (at least 3 newer commits)',
      since,
    },
  ],
  [
    '10 otherwise, with a waiver and a pending head',
    {
      state: 'pending',
      policy: { outcome: 'waived', reasons: [reason('security', 'waived')] },
    },
    { state: 'in-order' },
  ],
  [
    'precedence: lenient with an unmet requirement',
    {
      state: 'overdue',
      monitoring: 'lenient',
      policy: { outcome: 'missing', reasons: [reason('security', 'missing')] },
    },
    {
      state: 'to-fix',
      reason: 'requirement',
      sentence: 'security: not adopted',
    },
  ],
  [
    'precedence: ignored with a failed run',
    { monitoring: 'ignored', latest_check: check('FAIL') },
    { state: 'exempt', reason: 'ignored', sentence: 'Ignored' },
  ],
  [
    'precedence: a failed run before an unknown state',
    { state: 'unknown', latest_check: check('FAIL') },
    {
      state: 'to-fix',
      reason: 'ci-failed',
      sentence: 'The latest CI run failed',
      since,
    },
  ],
]

const plain = (verdict?: StateVerdict) =>
  verdict && {
    ...verdict,
    ...(verdict.sentence
      ? { sentence: verdict.sentence.replaceAll('\u00a0', ' ') }
      : {}),
  }

test.each(rows)('derives row %s', (_, changes, expected) => {
  expect(plain(repositoryState(entry(changes), now))).toEqual(expected)
})

test('gives every reason the state it belongs to', () => {
  for (const [, , verdict] of rows) {
    if (verdict.reason) {
      expect(reasonStates[verdict.reason]).toBe(verdict.state)
    }
  }
})

test('shows no since where the overview carries none', () => {
  expect(
    repositoryState(entry({ latest_check: check('FAIL'), since: null }), now),
  ).not.toHaveProperty('since')
})

test.each([
  ['present', '2026-11-02T09:00:00Z', '2026-11-02T09:00:00Z'],
  ['null', null, undefined],
  ['absent', undefined, undefined],
])(
  'takes since for an unmet requirement from unmet_since when %s, never the since of the status',
  (_, unmetSince, expected) => {
    const verdict = repositoryState(
      entry({
        policy: {
          outcome: 'missing',
          reasons: [reason('security', 'missing')],
          ...(unmetSince === undefined ? {} : { unmet_since: unmetSince }),
        },
      }),
      now,
    )
    expect(verdict?.reason).toBe('requirement')
    expect(verdict?.since).toBe(expected)
  },
)

test('gives an archived repository no state', () => {
  expect(repositoryState(entry({ archived: true }), now)).toBeUndefined()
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
      entry({
        policy: {
          outcome: 'no_evidence',
          reasons: [
            reason('docs', 'no_evidence'),
            reason('security', 'outdated'),
            reason('licensing', 'outdated'),
            reason('release', 'failing'),
            reason('privacy', 'waived'),
          ],
        },
      }),
    ),
  ).toBe('security, licensing: version too old; release: not passed in full')
})
