import { expect, test } from 'vitest'
import { compareVersions, newestVersion } from './version-order'

// @verifies REQ-0026 with the version decision of please-behave/why#96.
test('orders versions numerically by three parts', () => {
  const ascending = ['1.9.5', '1.10', '1.10.1', '2.0']
  expect(ascending.toReversed().sort(compareVersions)).toEqual(ascending)
})

// @verifies REQ-0026.
test('reads a missing patch as zero', () => {
  expect(compareVersions('1.2', '1.2.0')).toBe(0)
  expect(compareVersions('1.2', '1.2.1')).toBeLessThan(0)
})

// @verifies REQ-0026.
test('picks the highest version as the newest wherever it was registered', () => {
  const versions = ['1.10.1', '2.0', '1.9.5'].map((version) => ({ version }))
  expect(newestVersion(versions)?.version).toBe('2.0')
  expect(newestVersion([])).toBeUndefined()
})
