import { code, json } from './base.mjs'
import { setCompliance } from './rule-sets.mjs'

const day = 86_400_000
const dateIn = (days) =>
  new Date(Date.now() + days * day).toISOString().slice(0, 10)
const calendarDate = /^\d{4}-\d{2}-\d{2}$/u
const validDate = (value) =>
  calendarDate.test(value ?? '') &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)

const keys = ['rule_set_source', 'rule_set_path', 'rule_set_id', 'from', 'to']

/** Orders versions by their numeric parts, as the ledger does. */
function byNumber(left, right) {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0)
    if (difference !== 0) {
      return difference
    }
  }
  return 0
}

/**
 * The stretches in which each repository used a version: since a day of its own the version it uses today, and
 * before that, up to and including the day it moved, the next lower version in use today.
 */
function usage(bindings) {
  const versions = [...new Set(bindings.map(({ version }) => version))].sort(
    byNumber,
  )
  return bindings.flatMap(({ repository, version }, index) => {
    const moved = dateIn(-Math.min(3 + 11 * index, 300))
    const previous = versions[versions.indexOf(version) - 1]
    return [
      { repository, version, start: moved, end: dateIn(0) },
      ...(previous
        ? [{ repository, version: previous, start: dateIn(-330), end: moved }]
        : []),
    ]
  })
}

function periodDates(from, to) {
  const dates = []
  for (let at = Date.parse(from); at <= Date.parse(to); at += day) {
    dates.push(new Date(at).toISOString().slice(0, 10))
  }
  return dates
}

/** The versions of one Rule Set in use per day, derived from the repositories that use it today. */
export function ruleSetVersionsResponse(searchParams) {
  const given = [...searchParams.keys()]
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  if (
    given.length !== keys.length ||
    keys.some((key) => !searchParams.get(key)) ||
    !(validDate(from) && validDate(to)) ||
    from > to ||
    to > dateIn(0) ||
    periodDates(from, to).length > 400
  ) {
    return code(400, 'invalid_query')
  }
  const set = {
    source: searchParams.get('rule_set_source'),
    path: searchParams.get('rule_set_path'),
    id: searchParams.get('rule_set_id'),
  }
  const bindings = setCompliance(new URLSearchParams(set)).body
  const stretches = usage(bindings)
  const dates = periodDates(from, to)
  const versions = [...new Set(stretches.map(({ version }) => version))]
    .sort(byNumber)
    .map((version) => {
      const own = stretches.filter((entry) => entry.version === version)
      return {
        version,
        first_seen: own.map(({ start }) => start).sort()[0],
        last_seen: own
          .map(({ end }) => end)
          .sort()
          .at(-1),
        days: dates.map((date) => ({
          date,
          repositories: new Set(
            own
              .filter(({ start, end }) => start <= date && date <= end)
              .map(({ repository }) => repository),
          ).size,
        })),
      }
    })
    .filter(({ days }) => days.some(({ repositories }) => repositories > 0))
  return json(200, { set, versions })
}
