import { expect, test } from 'vitest'
import { fixtureTargets, respond } from '../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from './api/client'
import { comingUp, laterChanges, nextChange } from './coming-up'
import { offersDetails, withDetails } from './overview-details'

const read = (query: string) =>
  (
    respond(`${fixtureTargets.repositoryOverview}?${query}`)!
      .body as RepositoryOverview
  ).repositories

const plain = read('preview=overview-details')
const changes = read('preview=overview-details&policy_changes=true')
const older = read('preview=coming-up')

const named = (entries: readonly RepositoryOverviewEntry[], name: string) =>
  entries.find(({ repository }) => repository === `github.com/acme/${name}`)!

// @verifies REQ-0019.
test('asks only a ledger that carries the newer fields for details', () => {
  expect(offersDetails(plain)).toBe(true)
  expect(offersDetails(older)).toBe(false)
  expect(offersDetails([])).toBe(false)
})

// @verifies REQ-0019.
test('falls back to the next change until the later ones are read', () => {
  const entry = named(plain, 'policy-stage-soon')
  expect(laterChanges(entry)).toEqual([nextChange(entry)])
  for (const kind of ['idle', 'loading', 'failed'] as const) {
    expect(withDetails(plain, { kind })).toBe(plain)
  }
  const merged = withDetails(plain, { kind: 'loaded', value: changes })
  expect(laterChanges(named(merged, 'policy-stage-soon'))).toHaveLength(3)
})

// @verifies REQ-0019.
test('is ready for a date only when every Rule Set that changes on it is', () => {
  const change = (id: string, outcome: 'met' | 'missing') => ({
    date: '2027-01-10',
    kind: 'stage' as const,
    set: { source: 'github.com/acme/rules', path: `sets/${id}`, id },
    minimum_version: '2.0',
    outcome,
    ready: outcome === 'met',
  })
  const entry = {
    ...named(plain, 'policy-stage-soon'),
    policy_changes: [change('security', 'met'), change('baseline', 'missing')],
  }
  const [only, ...others] = laterChanges(entry)
  expect(others).toEqual([])
  expect(only).toMatchObject({
    ready: false,
    requirementStarts: true,
    waiverEnds: false,
    starting: [
      { set: { id: 'security' }, version: '2.0' },
      { set: { id: 'baseline' }, version: '2.0' },
    ],
    unmet: [{ set: { id: 'baseline' }, outcome: 'missing' }],
  })
  const [day] = comingUp([entry], new Date('2026-12-24T12:00:00Z'))
  expect(day).toMatchObject({ ready: 0, notReady: 1 })
})

// @verifies REQ-0039.
test('takes a head verdict only for the commit it was read for', () => {
  const verdicts = read('preview=overview-details&verdict=true')
  const entry = plain.find(({ head }) => head)!
  const merged = withDetails([entry], { kind: 'loaded', value: verdicts })
  expect(merged[0]!.head!.verdict).toEqual(
    verdicts.find(({ repository }) => repository === entry.repository)!.head!
      .verdict,
  )
  const moved = { ...entry, head: { ...entry.head!, commit: 'f'.repeat(39) } }
  expect(
    withDetails([moved], { kind: 'loaded', value: verdicts })[0]!.head,
  ).not.toHaveProperty('verdict')
})
