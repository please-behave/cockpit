export const markup = '<img src=x onerror=alert(1)>'

export const longOwner =
  'an-organization-with-an-unreasonably-long-name-that-has-to-wrap'

export const longName =
  'a-repository-name-that-keeps-going-and-going-until-it-has-to-wrap-on-every-narrow-tile'

export const longText =
  'This text is deliberately long so that it has to wrap on narrow screens without breaking the layout. '
    .repeat(6)
    .trim()

export const sha = (digit) => digit.repeat(40)

export const firstCharacter = /^./u

export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu

export const attestationRoute = /^\/v1\/attestations\/(?<id>[^/]+)$/u

export const ruleSource = 'github.com/please-behave/rules'

export const localRuleSource = 'github.com/acme/return-navigation'
/** One checkpoint and a few short rules of its own, so that both tiles fit into one row. */
export const sharedRowRepository = 'github.com/acme/gadget'

export const archivedLocalRuleIds = new Set(['retired-local'])

export { now } from '../clock.mjs'

/** The newest runs, releases and deployments: four weeks before `now`, so that history leads up to it. */
export const runsUpTo = Date.parse('2026-11-23T12:00:00Z')

export const uuid = (number) =>
  `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`

export const json = (status, body) => ({ status, body })

export const code = (status, value) => json(status, { code: value })

export const expectedError = (status, value, reason) => ({
  ...code(status, value),
  expectedError: reason,
})

export const matchesIdentity = (fixture, source, path, id) =>
  fixture.source === source && fixture.path === path && fixture.id === id

export function limitFrom(params) {
  if (!params.has('limit')) {
    return 100
  }
  const limit = Number(params.get('limit'))
  return Number.isInteger(limit) && limit >= 1 && limit <= 200
    ? limit
    : undefined
}

export const attestationFilters = [
  'sender',
  'overall',
  'execution_point',
  'context',
  'q',
]

const overallValues = ['PASS', 'FAIL', 'ERROR']

const whitespace = /\p{White_Space}+/u

export function validFilterValues(params, key) {
  const values = params.getAll(key)
  return (
    values.length <= 10 &&
    values.every(
      (value) =>
        value.length > 0 &&
        [...value].length <= 256 &&
        !value.includes('\0') &&
        (key !== 'overall' || overallValues.includes(value)) &&
        (key !== 'evidence' ||
          value === 'none' ||
          overallValues.includes(value)) &&
        (key !== 'q' || value.split(whitespace).some(Boolean)),
    )
  )
}

export function matchesParameter(params, key, test) {
  const values = params.getAll(key)
  return values.length === 0 || values.some(test)
}

export function matchesSearch(params, fields) {
  const text = fields.map((field) => field.toLowerCase())
  return matchesParameter(params, 'q', (value) =>
    value
      .split(whitespace)
      .filter(Boolean)
      .every((term) =>
        text.some((field) => field.includes(term.toLowerCase())),
      ),
  )
}

export function matchesFilters(summary, params) {
  return (
    matchesParameter(params, 'sender', (value) => summary.sender === value) &&
    matchesParameter(params, 'overall', (value) => summary.overall === value) &&
    matchesParameter(params, 'execution_point', (value) =>
      summary.execution_points.includes(value),
    ) &&
    matchesParameter(params, 'context', (value) => summary.context === value) &&
    matchesSearch(params, [summary.repository, summary.sender])
  )
}

// The fixture names use ASCII, so lowercased strings compare in ledger order.
export const compare = (a, b) => {
  if (a < b) {
    return -1
  }
  return a > b ? 1 : 0
}
