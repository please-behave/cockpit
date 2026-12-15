import { render } from 'lit'
import { expect, test } from 'vitest'
import { counted, keepTogether, versioned } from './line-breaks'

const noBreakSpace = '\u00a0'

const text = (template: ReturnType<typeof keepTogether>) => {
  const host = document.createElement('div')
  render(template, host)
  return host
}

// @verifies REQ-0015. A count stays with its label and a version with the end of its name.
test('joins a count with its label and a version with the last word of its name', () => {
  expect(counted(7, 'ready')).toBe(`7${noBreakSpace}ready`)
  expect(counted(9, 'not ready')).toBe(
    `9${noBreakSpace}not${noBreakSpace}ready`,
  )
  expect(versioned('Safety check', '1.2')).toBe(
    `Safety check${noBreakSpace}·${noBreakSpace}1.2`,
  )
  expect(versioned('Safety check')).toBe('Safety check')
})

// @verifies REQ-0015. Numbers stay with their words in any composed text and a date is not split at its hyphens.
test('keeps numbers with the word after them and a date in one unit', () => {
  const host = text(
    keepTogether('3.16 from 2027-01-01: 7 ready, 9 not ready and 2 more'),
  )
  expect(host.textContent).toBe(
    `3.16${noBreakSpace}from 2027-01-01: 7${noBreakSpace}ready, 9${noBreakSpace}not ready and 2${noBreakSpace}more`,
  )
  expect(host.querySelector('.nowrap')?.textContent).toBe('2027-01-01')
  expect(text(keepTogether('no digits here')).textContent).toBe(
    'no digits here',
  )
})
