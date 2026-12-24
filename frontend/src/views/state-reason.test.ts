import { html, render } from 'lit'
import { expect, test } from 'vitest'
import { fixtureTargets, respond } from '../../../tools/preview/fixtures.mjs'
import type { RepositoryOverview, RepositoryOverviewEntry } from '../api/client'
import { repositoryState } from '../repository-state'
import { rulePath } from './router'
import { stateReason } from './state-reason'

const details = (
  respond(`${fixtureTargets.repositoryOverview}?preview=overview-details`)!
    .body as RepositoryOverview
).repositories

const entryOf = (name: string) =>
  details.find(({ repository }) => repository === `github.com/acme/${name}`)!

function reasonOf(
  entry: RepositoryOverviewEntry,
  shown: number,
  every = false,
) {
  const root = document.createElement('p')
  render(
    html`${stateReason(entry, repositoryState(entry)!, shown, every)}`,
    root,
  )
  return {
    text: root.textContent!.replace(/\s+/gu, ' ').trim(),
    links: [...root.querySelectorAll('a')].map((a) => a.getAttribute('href')),
  }
}

// @verifies REQ-0065.
test('names the first rules of a failed CI run, each once and linked to its version', () => {
  const entry = entryOf('lenient-failed')
  const failed = entry.latest_check!.failed_rules!
  const { text, links } = reasonOf(entry, 2)
  expect(text).toBe(
    'The latest CI run failed: unrecorded-rule, license-file · 2.0 and 12 more',
  )
  expect(links).toEqual([rulePath(failed.entries[1]!, '2.0')])
  const twice = {
    ...entry,
    latest_check: {
      ...entry.latest_check!,
      failed_rules: {
        total: 2,
        entries: [failed.entries[1]!, failed.entries[1]!],
      },
    },
  }
  expect(reasonOf(twice, 2).text).toBe(
    'The latest CI run failed: license-file · 2.0',
  )
})

// @verifies REQ-0065.
test('names the rules of the first Rule Set that did not pass in full', () => {
  expect(reasonOf(entryOf('policy-failing'), 1).text).toBe(
    'baseline: not passed in full: version not registered',
  )
  const outdated = entryOf('policy-outdated')
  const failing = {
    ...outdated,
    policy: {
      ...outdated.policy!,
      reasons: outdated.policy!.reasons.toReversed(),
    },
  }
  expect(reasonOf(failing, 1).text).toBe(
    'licensing: not passed in full: license-file · 2.0 and 2 more; 1 more not met',
  )
})

// @verifies REQ-0039.
test('names every Rule Set that is not met, those with the same rules together', () => {
  expect(reasonOf(entryOf('policy-outdated'), 2, true).text).toBe(
    'security: version too old; licensing: not passed in full: license-file · 2.0, notice-file · 1.0 and 1 more',
  )
  const entry = entryOf('policy-outdated')
  const [, licensing] = entry.policy!.reasons
  const same = {
    ...entry,
    policy: {
      ...entry.policy!,
      reasons: [
        licensing!,
        { ...licensing!, set: { ...licensing!.set, id: 'notices' } },
      ],
    },
  }
  expect(reasonOf(same, 1, true).text).toBe(
    'licensing, notices: not passed in full: license-file · 2.0 and 2 more',
  )
})

// @verifies REQ-0065.
test('keeps the plain sentence for a ledger that names no rules', () => {
  const plain = (
    respond(fixtureTargets.repositoryOverview)!.body as RepositoryOverview
  ).repositories
  for (const entry of plain.filter(({ archived }) => !archived)) {
    expect(reasonOf(entry, 1).text).toBe(
      (repositoryState(entry)!.sentence ?? '').replace(/\s+/gu, ' '),
    )
  }
})
