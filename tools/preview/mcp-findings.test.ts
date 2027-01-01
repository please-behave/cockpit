// @verifies REQ-0098
// Keeps the input of the Rust test of list_findings: the preview fixtures and what the Overview
// counts for them, so that the tool is held to the numbers of the page.
import { expect, test } from 'vitest'
import type { RepositoryOverview } from '../../frontend/src/api/client'
import {
  repositoryState,
  stateCounts,
} from '../../frontend/src/repository-state'
import { parseSetKey, unmetReasons } from '../../frontend/src/unmet-sets'
import { unmetItems } from '../../frontend/src/views/overview-unmet'
import { fixtureTargets, respond } from './fixtures.mjs'

test('the preview fixtures of the MCP findings are current', async () => {
  const { body } = respond(fixtureTargets.repositoryOverview) as {
    body: RepositoryOverview
  }
  const { repositories } = body
  const counted = repositories.filter((entry) => {
    const state = repositoryState(entry)?.state
    return state !== undefined && state !== 'exempt'
  })
  const states = stateCounts(repositories)
  const ruleSets = unmetItems(counted)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
    .map(({ key, value }) => {
      const outcomes = { no_evidence: 0, missing: 0, outdated: 0, failing: 0 }
      for (const entry of counted) {
        for (const { set, outcome } of unmetReasons(entry)) {
          if (JSON.stringify([set.source, set.path, set.id]) === key) {
            outcomes[outcome as keyof typeof outcomes] += 1
          }
        }
      }
      return { ...parseSetKey(key), repositories: value, outcomes }
    })
  const data = {
    to_fix: states['to-fix'],
    not_checked: states['not-checked'],
    rule_sets: ruleSets,
    repositories: repositories.map((entry) => ({
      repository: entry.repository,
      archived: entry.archived,
      unverified: entry.unverified,
      deleted_at: entry.deleted_at,
      monitoring: entry.monitoring,
      conditions: entry.conditions,
      reasons: (entry.policy?.reasons ?? []).map(({ set, outcome }) => ({
        set,
        outcome,
      })),
    })),
  }
  await expect(`${JSON.stringify(data, null, 2)}\n`).toMatchFileSnapshot(
    '../../tests/mcp_findings/preview.json',
  )
})
