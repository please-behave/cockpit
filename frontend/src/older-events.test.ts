import { expect, test } from 'vitest'
import { keptOlder } from './older-events'

const events = (...ids: string[]) => ids.map((id) => ({ id }))

// @verifies REQ-0020.
test('keeps the older events behind the newly read ones without a gap or a double', () => {
  expect(
    keptOlder(events('n', 'd'), events('d', 'c'), events('b', 'a')),
  ).toEqual(events('c', 'b', 'a'))
  expect(
    keptOlder(events('n', 'm'), events('d', 'c'), events('b', 'a')),
  ).toBeUndefined()
  expect(keptOlder(events('d'), events('d'), undefined)).toBeUndefined()
})
