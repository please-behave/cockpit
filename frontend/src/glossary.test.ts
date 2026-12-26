import { expect, test } from 'vitest'
import { anchorOf, glossary } from './glossary'

/** The display terms of the vocabulary, the four states and the kinds of monitoring. */
const vocabulary = [
  'State',
  'In order',
  'To fix',
  'Not checked',
  'Exempt',
  'Never set up',
  'Run',
  'Checkpoint',
  'Variant',
  'Organization',
  'Reported by',
  'Agent',
  'Requirements',
  'Class',
  'Policy state',
  'Required now',
  'Upcoming requirement',
  'Ready',
  'Not ready',
  'Uses',
  'Needs',
  'Met',
  'Version too old',
  'Not passed in full',
  'Passed in full',
  'Not adopted',
  'No CI run',
  'Waived until',
  'Exemptions',
  'Passed',
  'Failed',
  'Full',
  'Lenient',
  'Ignored',
  'Check',
  'AI review',
  'Verified',
  'Same rule',
  'New version',
  'Unverified',
  'Unverified repository',
  'Error',
  'Could not run',
  'Not triggered',
  'Finding',
  'Local checks before push',
  'Local reruns',
  'Push record',
  'Local rules',
  'Unassigned',
  'Used by',
  'Met by',
  'Blocked most by',
  'Holds back now',
  'Lagging',
  'Rate',
  'Last problem',
  'Not registered',
  'As of',
  'History starts',
  'Evidenced in full',
  'Not evidenced in full',
  'Not knowable',
  'Statement for a period',
  'Archived',
]

// @verifies REQ-0064.
test('holds every term of the vocabulary once, each with a meaning', () => {
  expect(glossary.map(({ term }) => term).toSorted()).toEqual(
    vocabulary.toSorted(),
  )
  for (const entry of glossary) {
    expect(entry.meaning.trim(), entry.term).not.toBe('')
    expect(entry.product, entry.term).not.toBe(entry.term.toLowerCase())
    if (entry.previously) {
      expect(entry.previously.toLowerCase(), entry.term).not.toBe(
        entry.product?.toLowerCase(),
      )
    }
  }
})

// @verifies REQ-0064.
test('names the product terms of a run and a checkpoint', () => {
  const product = (term: string) =>
    glossary.find((entry) => entry.term === term)?.product
  expect(product('Run')).toBe('attestation')
  expect(product('Checkpoint')).toBe('execution point')
})

// @verifies REQ-0064.
test('derives unique, stable anchors from the display terms', () => {
  const anchors = glossary.map(({ term }) => anchorOf(term))
  expect(new Set(anchors).size).toBe(glossary.length)
  for (const anchor of anchors) {
    expect(anchor).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
  }
  expect(anchorOf('Run')).toBe('run')
  expect(anchorOf('Local checks before push')).toBe('local-checks-before-push')
  expect(anchorOf('No CI run')).toBe('no-ci-run')
})
