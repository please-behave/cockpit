// @verifies REQ-0083, REQ-0086, REQ-0087, REQ-0088.
import { html, nothing, render } from 'lit'
import { expect, test, vi } from 'vitest'
import {
  type ColumnTile,
  columnWidths,
  emptyParts,
  fittedColumns,
  type Tile,
  TileArrangement,
  TileColumns,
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

/** Tiles named a, b, c … by their priority. */
const tilesOf = (...heights: number[]): ColumnTile[] =>
  heights.map((height, index) => ({
    id: String.fromCharCode(97 + index),
    height,
    content: html`${nothing}`,
  }))

test.each([
  ['the heights measured for six tiles', [214, 356, 317, 303, 255, 82], 'ade'],
  ['one tile higher than all others', [100, 100, 900, 100, 100, 100], 'abdef'],
  ['a first tile higher than all others', [900, 100, 100, 100], 'a'],
  ['equal tiles, a tie that parts the first two', [100, 100, 100, 100], 'ac'],
  ['a tie between two others of the same height', [300, 300, 100, 100], 'ac'],
  ['a split that is closer by one pixel', [101, 100, 100, 100], 'ac'],
  ['a split that keeps the first two together', [100, 103, 102, 101], 'ab'],
  ['two tiles of any height', [900, 50], 'a'],
  ['one tile', [100], 'a'],
  ['no tile', [], ''],
] as const)(
  'puts the split of closest heights left for %s',
  (_case, heights, left) => {
    expect(tileColumns().shown(tilesOf(...heights))[0] ?? '').toBe(left)
  },
)

function tileColumns(wide = true) {
  vi.stubGlobal('matchMedia', () => ({ matches: wide }))
  const host = {
    renderRoot: document.createElement('div'),
    addController: vi.fn(),
    removeController: vi.fn(),
    requestUpdate: vi.fn(),
    updateComplete: Promise.resolve(true),
  }
  const layout = new TileColumns(host)
  vi.unstubAllGlobals()
  return {
    layout,
    shown(tiles: readonly ColumnTile[], settled = true) {
      render(layout.render(tiles, settled), host.renderRoot)
      return [...host.renderRoot.querySelectorAll('.tile-column')].map(
        (column) =>
          [...column.querySelectorAll<HTMLElement>('.tile')]
            .map(({ dataset }) => dataset.tile)
            .join(''),
      )
    },
  }
}

const without = (tiles: readonly ColumnTile[], ...ids: string[]) =>
  tiles.filter(({ id }) => !ids.includes(id))

test('decides the split once all reads have answered and keeps it until another scope', () => {
  const { layout, shown } = tileColumns()
  expect(shown(tilesOf(100, 100, 100, 100), false)).toEqual(['ac', 'bd'])
  expect(shown(tilesOf(300, 100, 100, 100))).toEqual(['a', 'bcd'])
  expect(shown(tilesOf(100, 100, 100, 100))).toEqual(['a', 'bcd'])
  layout.release()
  expect(shown(tilesOf(100, 100, 100, 100))).toEqual(['ac', 'bd'])
})

test('keeps the split shown when the viewer uses the columns before all reads answered', () => {
  const { layout, shown } = tileColumns()
  shown(tilesOf(100, 100, 100, 100), false)
  layout.hold()
  expect(shown(tilesOf(300, 100, 100, 100))).toEqual(['ac', 'bd'])
})

test('leaves the other tiles in their columns when one goes or comes', () => {
  const { shown } = tileColumns()
  const tiles = tilesOf(100, 100, 100, 100)
  expect(shown(without(tiles, 'd'))).toEqual(['a', 'bc'])
  expect(shown(tiles)).toEqual(['ad', 'bc'])
  expect(shown(without(tiles, 'a'))).toEqual(['d', 'bc'])
  expect(shown(without(tiles, 'b', 'c'))).toEqual(['ad'])
})

test('stacks all tiles by priority on a narrow page', () => {
  expect(tileColumns(false).shown(tilesOf(100, 100, 100))).toEqual(['abc'])
})
