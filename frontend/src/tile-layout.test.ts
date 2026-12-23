// @verifies REQ-0083.
import { expect, test } from 'vitest'
import {
  columnWidths,
  emptyParts,
  fittedColumns,
  type Tile,
  TileArrangement,
} from './tile-layout'

const small: Tile = { rows: 3, width: 400, opens: false }
const share = (left: Tile | undefined, right: Tile | undefined) =>
  new TileArrangement().shareRow('section', left, right)

test.each([
  ['equally many rows', small, small, true],
  ['one row more', small, { ...small, rows: 4 }, true],
  ['two rows more', small, { ...small, rows: 5 }, false],
  ['a tile too wide for half a row', small, { ...small, width: 900 }, false],
  ['a tile that opens in place', { ...small, opens: true }, small, false],
  ['an empty neighbour', small, undefined, false],
] as const)('decides about two tiles with %s', (_case, left, right, shared) => {
  expect(share(left, right)).toBe(shared)
})

test('keeps the first decision for a section while the data changes', () => {
  const arrangement = new TileArrangement()
  const longer = { ...small, rows: 9 }
  expect(arrangement.shareRow('fits', small, small)).toBe(true)
  expect(arrangement.shareRow('fits', small, longer)).toBe(true)
  expect(arrangement.shareRow('apart', small, longer)).toBe(false)
  expect(arrangement.shareRow('apart', small, small)).toBe(false)
})

test('gives a tile without its neighbour the full width, also after sharing', () => {
  const arrangement = new TileArrangement()
  arrangement.shareRow('section', small, small)
  expect(arrangement.shareRow('section', small, undefined)).toBe(false)
})

test('measures the columns by their longest text, a wrapping one by two lines', () => {
  const columns = [
    { label: 'Name', share: 50 },
    { label: 'Text', share: 50, overflow: 'wrap' as const },
  ]
  const words = 'one two three four five six seven eight nine ten'
  const [plain, wrapping] = columnWidths(columns, [
    [words, words],
    ['short', 'short'],
  ])
  expect(wrapping).toBeLessThan(plain!)
  const shares = fittedColumns(columns, [plain!, wrapping!]).map(
    (column) => column.share,
  )
  expect(shares[0]! + shares[1]!).toBeCloseTo(100)
  expect(shares[0]).toBeGreaterThan(shares[1]!)
})

test('names the empty parts in one line', () => {
  expect(emptyParts(['releases'])).toBe('No releases reported.')
  expect(emptyParts(['releases', 'deployments'])).toBe(
    'No releases or deployments reported.',
  )
})
