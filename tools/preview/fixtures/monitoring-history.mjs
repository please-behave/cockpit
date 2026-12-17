import { code, json, markup } from './base.mjs'
import { releaseRepository } from './releases.mjs'

export const pagedHistoryRepository = 'github.com/acme/policy-lenient'

const day = 86_400_000
const now = Date.now()

const event = (id, daysAgo, mode, note, actorName = 'Ada Lovelace') => ({
  id: String(id),
  event: mode === null ? 'clear' : 'set',
  mode,
  note: mode === null ? null : note,
  actor: '1001',
  actor_name: actorName,
  occurred_at: new Date(now - daysAgo * day).toISOString(),
})

// Newest first, as the ledger answers.
const setChangeClear = [
  event(3, 1, null, null, `Grace ${markup}`),
  event(2, 6, 'ignored', `Retired in favour of another service ${markup}`),
  event(
    1,
    20,
    'lenient',
    'Migration to the shared pipeline is under way and its first runs fail for reasons that are understood',
  ),
]

const longHistory = Array.from({ length: 14 }, (_, index) =>
  event(
    100 - index,
    2 + index * 3,
    index % 2 === 0 ? 'lenient' : 'ignored',
    `Review ${14 - index}: not part of the release process`,
    index % 3 === 0 ? 'Grace Hopper' : 'Ada Lovelace',
  ),
)

const histories = {
  [releaseRepository]: setChangeClear,
  [pagedHistoryRepository]: longHistory,
}

export function monitoringHistoryResponse(searchParams) {
  const repository = searchParams.get('repository')
  const limit = Number(searchParams.get('limit') ?? 100)
  const before = searchParams.get('before')
  if (!repository || !Number.isInteger(limit) || limit < 1 || limit > 200) {
    return code(400, 'invalid_query')
  }
  const events = histories[repository] ?? []
  const start =
    before === null ? 0 : events.findIndex(({ id }) => id === before) + 1
  if (before !== null && start === 0) {
    return code(400, 'invalid_query')
  }
  return json(200, events.slice(start, start + limit))
}
