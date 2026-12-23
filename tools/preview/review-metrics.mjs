export const viewportHeight = 900
export const widths = [1440, 1024, 640, 320]
export const themes = ['light', 'dark']
const visibleText = /\S/u

/** Query each open root once, without mixing selectors across shadow boundaries. */
export function queryDeep(root, selector) {
  const matches = [...root.querySelectorAll(selector)]
  const nested = []
  if (root.shadowRoot) {
    nested.push(root.shadowRoot)
  }
  for (const element of root.querySelectorAll('*')) {
    if (element.shadowRoot) {
      nested.push(element.shadowRoot)
    }
  }
  for (const shadowRoot of nested) {
    for (const match of queryDeep(shadowRoot, selector)) {
      matches.push(match)
    }
  }
  return matches
}

export function composedParent(element) {
  return (
    element.assignedSlot ?? element.parentElement ?? element.getRootNode().host
  )
}

export function children(node) {
  if (node.localName === 'slot') {
    const assigned = node.assignedNodes()
    if (assigned.length > 0) {
      return assigned
    }
  }
  return (node.shadowRoot ?? node).childNodes
}

/** Compare fractional coordinates with the same precision used in the displayed heights. */
export function fullyVisible(rect, top, bottom) {
  return (
    rect.height > 0 &&
    Math.round(rect.top * 100) >= Math.round(top * 100) &&
    Math.round(rect.bottom * 100) <= Math.round(bottom * 100)
  )
}

function visibleInViewport(entry, height, styleFor) {
  let top = 0
  let bottom = height
  for (
    let parent = composedParent(entry);
    parent;
    parent = composedParent(parent)
  ) {
    if (parent.localName === 'html' || parent.localName === 'body') {
      break
    }
    if (styleFor(parent).overflowY === 'visible') {
      continue
    }
    const innerTop = parent.getBoundingClientRect().top + parent.clientTop
    top = Math.max(top, innerTop)
    bottom = Math.min(bottom, innerTop + parent.clientHeight)
  }
  return fullyVisible(entry.getBoundingClientRect(), top, bottom)
}

export function spansLines(rects) {
  let latestTop = Number.NEGATIVE_INFINITY
  let earliestBottom = Number.POSITIVE_INFINITY
  for (const { top, bottom, width } of rects) {
    if (width <= 0 || bottom <= top) {
      continue
    }
    latestTop = Math.max(latestTop, top)
    earliestBottom = Math.min(earliestBottom, bottom)
  }
  return latestTop >= earliestBottom
}

/** Group text fragments within each flow of inline text, so stacked fields do not count as wrapping. */
function wraps(entry, styleFor) {
  const lines = new Map()
  const range = entry.ownerDocument.createRange()
  function visit(node, flow) {
    if (node.nodeType === 3) {
      if (!visibleText.test(node.data)) {
        return
      }
      range.selectNodeContents(node)
      lines.get(flow).push(...range.getClientRects())
      return
    }
    if (node.nodeType !== 1 || node.namespaceURI !== entry.namespaceURI) {
      return
    }
    const { display, visibility, position } = styleFor(node)
    if (
      display === 'none' ||
      visibility !== 'visible' ||
      position === 'absolute' ||
      position === 'fixed'
    ) {
      return
    }
    const startsFlow =
      node === entry || !['inline', 'contents'].includes(display)
    if (startsFlow) {
      lines.set(node, [])
    }
    for (const child of children(node)) {
      visit(child, startsFlow ? node : flow)
    }
  }
  visit(entry, entry)
  return [...lines.values()].some(spansLines)
}

/**
 * Values that belong together: a number with its word or unit, a date in full, a name with its
 * version after a middle dot and the digits of a number, not of a long identifier. A line may break
 * between such units, not inside one. Digits that end an identifier, as in test-002, are no number. A date in full keeps its parts together with no-break spaces.
 */
const units = [
  /(?<!\p{L}[\p{L}\d._-]*)\d(?:[\d.,:]*\d)?[ \u00a0]+\p{L}[\p{L}'-]*/gu,
  /\d{4}-\d{2}-\d{2}(?:T[\d:]+Z)?/gu,
  /\d{1,2}\u00a0\p{L}+\u00a0\d{4}|\p{L}+\u00a0\d{1,2},?\u00a0\d{4}/gu,
  /[\p{L}\d][\p{L}\d._-]*[ ]·[ ]\d[\d.]*/gu,
  /(?<![\p{L}\d])\d(?:[\d.,:]{0,10}\d)?(?![\p{L}\d])/gu,
]

function textRoots(root) {
  return [
    root,
    ...queryDeep(root, '*').flatMap((element) => element.shadowRoot ?? []),
  ]
}

function lineCount(range) {
  const tops = [...(range.getClientRects?.() ?? [])]
    .filter(({ height }) => height > 0)
    .map(({ top }) => Math.round(top))
  return new Set(tops).size
}

/** Text of the values that a line break splits, one entry per split value, of rendered text only. */
function brokenValues(document, styleFor) {
  const broken = []
  const roots = new Set(textRoots(document.body))
  for (const root of roots) {
    const walker = document.createTreeWalker(root, 4)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (
        !parent ||
        ['hidden', 'collapse'].includes(styleFor(parent).visibility) ||
        parent.checkVisibility?.() === false
      ) {
        continue
      }
      for (const unit of units) {
        for (const match of node.data.matchAll(unit)) {
          const range = document.createRange()
          range.setStart(node, match.index)
          range.setEnd(node, match.index + match[0].length)
          if (lineCount(range) > 1) {
            broken.push(match[0])
          }
        }
      }
    }
  }
  return broken
}

/** Linked numbers of a verdict sentence whose box is wider than their text, which shows as a gap before the next word. */
function verdictGaps(document) {
  return queryDeep(document, '#verdict a, .verdict a').filter((link) => {
    const range = document.createRange()
    range.selectNodeContents(link)
    return (
      link.getBoundingClientRect().width - range.getBoundingClientRect().width >
      1
    )
  }).length
}

/** How far the page itself scrolls sideways; a table that scrolls inside its own region does not count. */
function pageOverflow(document) {
  const page = document.documentElement
  return Math.max(0, page.scrollWidth - page.clientWidth)
}

/** Largest horizontal scroll distance of a scroll region inside the page, such as a wide table. */
function regionScroll(document, styleFor) {
  let overflow = 0
  for (const element of queryDeep(document.body, '*')) {
    if (!element.clientWidth) {
      continue
    }
    const excess = element.scrollWidth - element.clientWidth
    if (
      excess > overflow &&
      ['auto', 'scroll'].includes(styleFor(element).overflowX)
    ) {
      overflow = excess
    }
  }
  return overflow
}

const round = (value) => Math.round(value * 100) / 100

const probeOffset = 3

/**
 * Probe each divider on both sides of its line, because a clipped divider only answers on one.
 * A divider that is not rendered, or that lies beyond the edge of the scrolling region, is reached
 * by opening its section or scrolling and is not probed.
 */
function dividerReach(root) {
  const dividers = [...root.querySelectorAll('pb-column-divider')]
  const region = root.querySelector('.scroll')?.getBoundingClientRect()
  const unreachable = dividers.filter((divider) => {
    const { left, width, top, height } = divider.getBoundingClientRect()
    const centre = left + width / 2
    const inView =
      divider.checkVisibility?.() !== false &&
      (!region ||
        (centre - probeOffset >= region.left &&
          centre + probeOffset < region.right))
    return (
      inView &&
      [-probeOffset, probeOffset].some((offset) => {
        const hit = root.elementFromPoint(centre + offset, top + height / 2)
        return hit !== null && hit !== divider
      })
    )
  })
  return { count: dividers.length, unreachable: unreachable.length }
}

const verticalTolerance = 1
/** A cell pushed down by less than most of a line is the baseline alignment of mixed content. */
const pushedDownLines = 0.75

/**
 * Top and bottom edge of the rendered content of a cell; null for a cell without any. The content of
 * shadow roots counts as well: the line box of an inline shadow host sits where the host's own
 * baseline puts it, which can be the last line of an inline-block inside it rather than its first.
 */
function contentExtent(cell) {
  const roots = [
    cell,
    ...queryDeep(cell, '*').flatMap(({ shadowRoot }) => shadowRoot ?? []),
  ]
  const rects = roots
    .flatMap((root) => {
      const range = cell.ownerDocument.createRange()
      range.selectNodeContents(root)
      return [...(range.getClientRects?.() ?? [])]
    })
    .filter(({ height }) => height > 0)
  return rects.length === 0
    ? null
    : {
        top: Math.min(...rects.map(({ top }) => top)),
        bottom: Math.max(...rects.map(({ bottom }) => bottom)),
      }
}

/**
 * Body rows whose content leaves the row vertically, and rows with a cell whose content starts below
 * its own padding. The first is a row that is too short for its content and overlaps its neighbour;
 * the second is a short value that hangs beside the last line of a wrapped one instead of starting at
 * the top of the row.
 */
function verticalDefects(rows) {
  let overflowing = 0
  let pushedDown = 0
  for (const row of rows) {
    const { top, bottom } = row.getBoundingClientRect()
    const cells = [...row.children].flatMap((cell) => {
      const extent = contentExtent(cell)
      return extent ? [{ cell, ...extent }] : []
    })
    if (
      cells.some(
        (entry) =>
          entry.top < top - verticalTolerance ||
          entry.bottom > bottom + verticalTolerance,
      )
    ) {
      overflowing += 1
    }
    if (
      cells.some(({ cell, top: contentTop }) => {
        const style = cell.ownerDocument.defaultView.getComputedStyle(cell)
        const line =
          Number.parseFloat(style.lineHeight) ||
          Number.parseFloat(style.fontSize)
        const padding = Number.parseFloat(style.paddingTop) || 0
        return (
          contentTop - cell.getBoundingClientRect().top - padding >
          pushedDownLines * line
        )
      })
    ) {
      pushedDown += 1
    }
  }
  return { overflowing, pushedDown }
}

/** The parent in the rendered tree: the slot a node is assigned to, else its parent or shadow host. */
const renderedParent = (node) =>
  node.assignedSlot ?? node.parentElement ?? node.parentNode?.host ?? null

/**
 * Whether visible text of a cell reaches past the cell's own left or right edge, so that it paints
 * over a neighbouring cell. Text that the cell or an element inside it clips, such as a value cut
 * with an ellipsis, counts only as far as it shows.
 */
function textBeyondCell(cell) {
  const document = cell.ownerDocument
  const bounds = cell.getBoundingClientRect()
  const walker = document.createTreeWalker(
    cell,
    document.defaultView.NodeFilter.SHOW_TEXT,
  )
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.textContent.trim()) {
      continue
    }
    const range = document.createRange()
    range.selectNodeContents(text)
    for (const rect of range.getClientRects?.() ?? []) {
      const { left, right } = shownPart(rect, text, cell)
      if (
        right - left > 0 &&
        (left < bounds.left - 1 || right > bounds.right + 1)
      ) {
        return true
      }
    }
  }
  return false
}

/** The horizontal part of a text box that no element up to and including its cell clips. */
function shownPart(rect, text, cell) {
  const view = cell.ownerDocument.defaultView
  let { left, right } = rect
  for (
    let element = renderedParent(text);
    element;
    element = element === cell ? null : renderedParent(element)
  ) {
    if (
      element.nodeType === 1 &&
      view.getComputedStyle(element).overflowX !== 'visible'
    ) {
      const clip = element.getBoundingClientRect()
      left = Math.max(left, clip.left)
      right = Math.min(right, clip.right)
    }
  }
  return { left, right }
}

/** Column widths and the tallest body row of every data table, whose cells live in shadow roots. */
function measureTables(document) {
  return queryDeep(document.body, 'pb-data-table').map((element) => {
    const root = element.shadowRoot
    const headers = [...(root?.querySelectorAll('thead th') ?? [])]
    const columnWidths = headers.map((cell) =>
      round(cell.getBoundingClientRect().width),
    )
    // A table in a closed disclosure is skipped by the browser and sizes its columns only once opened.
    const rendered = element.checkVisibility?.() !== false
    const belowMinimum = headers.filter((cell) => {
      if (!rendered) {
        return false
      }
      const { width } = cell.getBoundingClientRect()
      return width > 0 && width < Number(cell.dataset.minimum ?? 0) - 1
    }).length
    const bodyRows = [...(root?.querySelectorAll('tbody tr') ?? [])]
    const textOutsideCell = rendered
      ? bodyRows.flatMap((row) => [...row.children]).filter(textBeyondCell)
          .length
      : 0
    const tallest = bodyRows.reduce(
      (height, row) => Math.max(height, row.getBoundingClientRect().height),
      0,
    )
    const dividers = root ? dividerReach(root) : { count: 0, unreachable: 0 }
    return {
      label: root?.querySelector('caption')?.textContent.trim() ?? '',
      columns: columnWidths,
      belowMinimum,
      textOutsideCell,
      maxRowHeight: round(tallest),
      rows: verticalDefects(bodyRows),
      dividers,
    }
  })
}

/** Where the content of a tile ends, with the padding and border the tile keeps below it. */
function contentBottom(tile, styleFor) {
  const { bottom } = tile.getBoundingClientRect()
  const frame = tile.shadowRoot?.querySelector('section')
  if (!frame) {
    return bottom
  }
  const contents = [...frame.children]
    .flatMap((child) =>
      child.localName === 'slot'
        ? child.assignedElements({ flatten: true })
        : child,
    )
    .map((element) => element.getBoundingClientRect())
    .filter(({ height }) => height > 0)
  const { paddingBottom, borderBottomWidth } = styleFor(frame)
  const kept =
    (Number.parseFloat(paddingBottom) || 0) +
    (Number.parseFloat(borderBottomWidth) || 0)
  return Math.min(
    bottom,
    Math.max(...contents.map((rect) => rect.bottom)) + kept,
  )
}

/** The outermost tiles in groups that overlap vertically, so that each group is one row of the page. */
function tileRows(document) {
  const tiles = queryDeep(document.body, 'pb-widget')
    .filter((tile) => {
      let parent = composedParent(tile)
      while (parent && parent.localName !== 'pb-widget') {
        parent = composedParent(parent)
      }
      return !parent && tile.checkVisibility?.() !== false
    })
    .map((tile) => ({ tile, rect: tile.getBoundingClientRect() }))
    .filter(({ rect }) => rect.height > 0)
    .sort((a, b) => a.rect.top - b.rect.top)
  const rows = []
  let bottom = Number.NEGATIVE_INFINITY
  for (const entry of tiles) {
    if (entry.rect.top >= bottom - verticalTolerance) {
      rows.push([])
      bottom = Number.NEGATIVE_INFINITY
    }
    rows.at(-1).push(entry)
    bottom = Math.max(bottom, entry.rect.bottom)
  }
  return rows
}

/**
 * The rows that several tiles share, with the empty area in square pixels: what a column leaves free
 * below its tiles, and what a tile stretched to the height of its row leaves free inside.
 */
function sharedRows(document, styleFor) {
  return tileRows(document).flatMap((row) => {
    const columns = Map.groupBy(row, ({ rect }) => Math.round(rect.left))
    if (columns.size < 2) {
      return []
    }
    const bottom = Math.max(...row.map(({ rect }) => rect.bottom))
    let empty = 0
    for (const column of columns.values()) {
      for (const [index, { tile, rect }] of column.entries()) {
        const next = column[index + 1]
        const gap = next
          ? Number.parseFloat(styleFor(composedParent(next.tile)).rowGap) || 0
          : 0
        const free =
          (next?.rect.top ?? bottom) - gap - contentBottom(tile, styleFor)
        empty += rect.width * Math.max(0, free)
      }
    }
    return [
      { tiles: row.map(({ tile }) => tile.heading), empty: Math.round(empty) },
    ]
  })
}

/** Height of the page header: the headline row of a view, else its heading; null without a heading. */
function headlineHeight(root) {
  const [headline] = root ? queryDeep(root, '.headline, h1') : []
  return headline ? round(headline.getBoundingClientRect().height) : null
}

export function measure(document, entries, root) {
  const page = document.documentElement
  const shell = queryDeep(document, 'pb-app-shell')[0]?.shadowRoot
  const height = (selector) => {
    const rect = shell?.querySelector(selector)?.getBoundingClientRect()
    return rect ? Math.round(rect.height * 100) / 100 : 0
  }
  const styles = new WeakMap()
  function styleFor(element) {
    if (!styles.has(element)) {
      styles.set(element, document.defaultView.getComputedStyle(element))
    }
    return styles.get(element)
  }
  const rendered = entries.filter(
    (entry) =>
      entry.getBoundingClientRect().height > 0 &&
      styleFor(entry).visibility === 'visible',
  )
  const shared = sharedRows(document, styleFor)
  return {
    visible: rendered.filter((entry) =>
      visibleInViewport(
        entry,
        Math.min(viewportHeight, page.clientHeight),
        styleFor,
      ),
    ).length,
    header: height('header'),
    toolbar: height('.toolbar'),
    headline: headlineHeight(root),
    height: page.scrollHeight,
    wrapped: rendered.filter((entry) => wraps(entry, styleFor)).length,
    pageOverflow: pageOverflow(document),
    regionScroll: regionScroll(document, styleFor),
    brokenValues: brokenValues(document, styleFor),
    verdictGaps: verdictGaps(document),
    sharedRows: shared,
    emptyBesideTiles: shared.reduce((sum, { empty }) => sum + empty, 0),
    tables: measureTables(document),
  }
}

/** The page header of a view stays below this height; a collapsed grid shows up as a far taller one. */
const headlineLimit = 400
const headlineLimits = { 'Rule detail (long values)': 700 }

/** List only what needs a look: one entry per view, width and theme and problem. */
export function failures(measurements, unexpectedMessages = []) {
  const problems = []
  for (const {
    view,
    width,
    theme,
    error,
    headline,
    brokenValues: split = [],
    verdictGaps: gaps = 0,
    pageOverflow: pageScroll = 0,
    tables = [],
  } of measurements) {
    const add = (reason) => problems.push({ view, width, theme, reason })
    if (error) {
      add(`frame failed: ${error}`)
      continue
    }
    const limit = headlineLimits[view] ?? headlineLimit
    if (headline === 0 || headline > limit) {
      add(`page header ${headline} px, limit ${limit} px`)
    }
    if (split.length > 0) {
      add(
        `${split.length} values broken across lines, for example ${[...new Set(split)].slice(0, 3).join(' | ')}`,
      )
    }
    if (pageScroll > 0) {
      add(`page scrolls sideways by ${pageScroll} px`)
    }
    if (gaps > 0) {
      add(
        `${gaps} linked numbers in the verdict with a gap before the next word`,
      )
    }
    tableFailures(tables).forEach(add)
  }
  return [...problems, ...unexpectedMessages]
}

function tableFailures(tables) {
  const reasons = []
  for (const {
    label,
    dividers,
    rows,
    belowMinimum,
    textOutsideCell,
  } of tables) {
    if (belowMinimum > 0) {
      reasons.push(
        `${belowMinimum} columns narrower than their minimum in table ${label}`,
      )
    }
    if (textOutsideCell > 0) {
      reasons.push(
        `${textOutsideCell} cells with text reaching past their edge in table ${label}`,
      )
    }
    if (rows?.overflowing > 0) {
      reasons.push(
        `${rows.overflowing} rows with content outside the row in table ${label}`,
      )
    }
    if (rows?.pushedDown > 0) {
      reasons.push(
        `${rows.pushedDown} rows with content pushed below the top of its cell in table ${label}`,
      )
    }
    if (dividers.unreachable > 0) {
      reasons.push(
        `${dividers.unreachable} unreachable dividers in table ${label}`,
      )
    }
  }
  return reasons
}
