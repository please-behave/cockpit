import { render, type TemplateResult } from 'lit'
import { expect, test } from 'vitest'
import { type Result, ruleCell } from './views/attestation-results'
import { ruleLink } from './views/rule-columns'

const rule = {
  source: 'github.com/acme/rules',
  path: 'checks/secrets',
  id: 'no-secrets',
  version: '1.0',
}

const result: Result = {
  id: 'no-secrets',
  name: 'No secrets in the repository',
  kind: 'check',
  status: 'PASS',
  rule,
  verification: { status: 'verified' },
}

function keptVersions(cell: TemplateResult | string) {
  const host = document.createElement('div')
  render(cell, host)
  return Array.from(
    host.querySelectorAll('.nowrap'),
    (element) => element.textContent,
  )
}

// @verifies REQ-0018. A rule cell keeps the version number on one line, linked or not.
test.each([
  ['a linked result', ruleCell(result)],
  [
    'an unregistered result',
    ruleCell({
      ...result,
      verification: { status: 'unverified', reason: 'unregistered' },
    }),
  ],
  ['a rule link', ruleLink({ ...rule, kind: 'check' }, '/rules')],
])('keeps the version of %s on one line', (_, cell) => {
  expect(keptVersions(cell)).toEqual(['·\u00a01.0'])
})
