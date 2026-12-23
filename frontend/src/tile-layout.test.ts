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

test('counts a row that would wrap at half the width as not fitting', () => {
  const columns = [
    { label: 'Name', share: 50 },
    { label: 'Text', share: 50, overflow: 'wrap' as const },
  ]
  const tileWith = (text: string): Tile => ({
    ...small,
    width: columnWidths(columns, [['short', text]]).reduce(
      (sum, width) => sum + width,
    ),
  })
  expect(share(small, tileWith('one line of text'))).toBe(true)
  expect(share(small, tileWith('several words '.repeat(8)))).toBe(false)
})

test('gives the wider column the larger share', () => {
  const columns = [
    { label: 'Name', share: 50 },
    { label: 'Text', share: 50 },
  ]
  const [first, second] = fittedColumns(columns, [300, 100])
  expect([first!.share, second!.share]).toEqual([75, 25])
})

const list = (opened: number): Tile => ({
  rows: 5,
  width: 400,
  opens: opened > 5,
  opened: { rows: opened, width: 400 },
})

test.each([
  ['closed lists of any length', list(25), list(9), false, 'row'],
  ['opened lists of equal length', list(25), list(25), true, 'row'],
  ['opened lists of unequal length', list(25), list(9), true, 'stacked'],
  [
    'an opened list whose rows wrap',
    list(25),
    { ...list(25), opened: { rows: 25, width: 900 } },
    true,
    'stacked',
  ],
  [
    'closed lists that differ',
    list(25),
    { ...list(3), rows: 3 },
    false,
    'apart',
  ],
  ['an empty list', list(25), undefined, false, 'apart'],
] as const)(
  'arranges two lists under one control: %s',
  (_case, left, right, open, arranged) => {
    expect(new TileArrangement().shareLists('lists', left, right, open)).toBe(
      arranged,
    )
  },
)

test('names the empty parts in one line', () => {
  expect(emptyParts(['releases'])).toBe('No releases reported.')
  expect(emptyParts(['releases', 'deployments'])).toBe(
    'No releases or deployments reported.',
  )
})
