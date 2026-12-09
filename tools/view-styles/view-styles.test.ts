// @vitest-environment node
import { expect, test } from 'vitest'
import { exceptions, tableExceptions } from './exceptions'
import {
  findings,
  tableFindings,
  unexplained,
  unnamedTables,
  unused,
  viewSources,
  type Exception,
} from './view-styles'

const view = (rules: string) =>
  `static override styles = css\`\n  @layer components {\n${rules}\n  }\n\`;`

test('flags borders, backgrounds, radii, shadows, colors, font size and weight', () => {
  const source = view(`
    select { border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--surface); }
    .note { color: var(--text-muted); font-size: var(--type-meta); font-weight: bold; box-shadow: none; }
    pb-data-table::part(name) { font: inherit; }
  `)
  expect(
    findings('sample.ts', source).map(
      ({ selector, property }) => `${selector} ${property}`,
    ),
  ).toEqual([
    'select border',
    'select border-radius',
    'select background',
    '.note color',
    '.note font-size',
    '.note font-weight',
    '.note box-shadow',
    'pb-data-table::part(name) font',
  ])
})

test('reports the source line of a finding', () => {
  expect(
    findings('sample.ts', `\n\n${view('.a { color: red; }')}`)[0]!.line,
  ).toBe(5)
})

test('accepts layout-only styles', () => {
  const source = view(`
    :host { display: block; overflow-wrap: anywhere; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: var(--space-2); margin: 0; padding: 0; }
    .row { display: flex; flex-wrap: wrap; align-items: baseline; inline-size: 20%; min-block-size: 24px; }
  `)
  expect(findings('sample.ts', source)).toEqual([])
})

test('ignores interpolations and code outside style blocks', () => {
  const source = `const color = 'red'; ${view('.a { display: block; }')}`
  expect(findings('sample.ts', source)).toEqual([])
})

test('lets an exception cover a selector in its file only', () => {
  const found = findings('a.ts', view('.a { color: red; } .b { color: red; }'))
  const entry: Exception = { file: 'a.ts', selector: '.a', reason: 'Because.' }
  expect(unexplained(found, [entry]).map(({ selector }) => selector)).toEqual([
    '.b',
  ])
  expect(unexplained(found, [{ ...entry, file: 'b.ts' }])).toHaveLength(2)
  expect(unused(found, [entry, { ...entry, selector: '.gone' }])).toEqual([
    { ...entry, selector: '.gone' },
  ])
})

test('every exception states its reason', () => {
  for (const entry of exceptions) {
    expect(entry.reason.trim(), `${entry.file} ${entry.selector}`).not.toBe('')
  }
})

test('views style no shared elements beyond the listed exceptions', () => {
  const sources = viewSources(
    new URL('../../frontend/src/views', import.meta.url).pathname,
  )
  const found = sources.flatMap(({ file, source }) => findings(file, source))
  expect(
    unexplained(found, exceptions).map(
      ({ file, line, selector, property }) =>
        `${file}:${line} ${selector} ${property}`,
    ),
  ).toEqual([])
  expect(unused(found, exceptions)).toEqual([])
})

test('flags layout through parts and custom properties on the table', () => {
  const source = view(`
    pb-data-table::part(name) { min-inline-size: 10ch; }
    pb-data-table { --narrow-width: 8ch; container-type: inline-size; }
    pb-data-table + pb-data-table { margin-block-start: var(--space-4); }
    section { --size: 1px; }
  `)
  expect(
    tableFindings('sample.ts', source).map(
      ({ selector, property }) => `${selector} ${property}`,
    ),
  ).toEqual([
    'pb-data-table::part(name) ::part',
    'pb-data-table --narrow-width',
  ])
})

test('requires a name on every table in a view', () => {
  expect(
    unnamedTables(
      `<pb-data-table name="a" .rows=\${r}></pb-data-table><pb-data-table .name=\${n}></pb-data-table><pb-data-table label="x"></pb-data-table>`,
    ),
  ).toBe(1)
})

test('every table exception states its reason', () => {
  for (const entry of tableExceptions) {
    expect(entry.reason.trim(), `${entry.file} ${entry.selector}`).not.toBe('')
  }
})

// @verifies REQ-0018.
test('views neither style the table from outside nor leave it unnamed', () => {
  const sources = viewSources(
    new URL('../../frontend/src/views', import.meta.url).pathname,
  )
  const found = sources.flatMap(({ file, source }) =>
    tableFindings(file, source),
  )
  expect(
    unexplained(found, tableExceptions).map(
      ({ file, line, selector, property }) =>
        `${file}:${line} ${selector} ${property}`,
    ),
  ).toEqual([])
  expect(unused(found, tableExceptions)).toEqual([])
  expect(
    sources
      .filter(({ source }) => unnamedTables(source) > 0)
      .map(({ file }) => file),
  ).toEqual([])
})

test('views declare no column bounds or modes', () => {
  const sources = viewSources(
    new URL('../../frontend/src/views', import.meta.url).pathname,
  )
  expect(
    sources
      .filter(({ source }) =>
        /\bmode: '(?:content|fill)'|\bwidth: \{|\bcolumn-storage\b/u.test(
          source,
        ),
      )
      .map(({ file }) => file),
  ).toEqual([])
})
