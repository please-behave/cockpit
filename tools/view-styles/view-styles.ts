import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const frontend = createRequire(
  new URL('../../frontend/package.json', import.meta.url),
)
const { parse } = frontend('postcss') as typeof import('postcss')

const customProperty = /^--/u
const namedAttribute = /(?:^|\s)\.?name=/u
const tableTag = /<pb-data-table\b(?<attributes>[^>]*)>/gu

const visual =
  /^(?:border(?:-.+)?|background(?:-.+)?|box-shadow|text-shadow|color|font|font-size|font-weight)$/u

export interface Exception {
  file: string
  selector: string
  reason: string
}

export interface Finding {
  file: string
  selector: string
  property: string
  line: number
}

function styleBlocks(source: string) {
  return [...source.matchAll(/\bcss`(?<content>[^`]*)`/gu)].flatMap((match) => {
    const [, content] = match
    if (content === undefined) {
      return []
    }
    const css = content.replace(/\$\{[^}]*\}/gu, (expression) =>
      expression.replace(/[^\n]/gu, ' '),
    )
    const start =
      source.slice(0, match.index + 'css`'.length).split('\n').length - 1
    return [{ css, start }]
  })
}

export function findings(file: string, source: string): Finding[] {
  const found: Finding[] = []
  for (const { css, start } of styleBlocks(source)) {
    parse(css).walkDecls((declaration) => {
      if (
        !visual.test(declaration.prop) ||
        declaration.parent?.type !== 'rule'
      ) {
        return
      }
      found.push({
        file,
        selector: (
          declaration.parent as import('postcss').Rule
        ).selector.replace(/\s+/gu, ' '),
        property: declaration.prop,
        line: start + (declaration.source?.start?.line ?? 1),
      })
    })
  }
  return found
}

/** Rules that style the table from outside: through a part or by setting a custom property on it. */
export function tableFindings(file: string, source: string): Finding[] {
  const found: Finding[] = []
  for (const { css, start } of styleBlocks(source)) {
    parse(css).walkRules((rule) => {
      if (!rule.selector.includes('pb-data-table')) {
        return
      }
      const selector = rule.selector.replace(/\s+/gu, ' ')
      const line = start + (rule.source?.start?.line ?? 1)
      if (selector.includes('::part(')) {
        found.push({ file, selector, property: '::part', line })
      }
      rule.walkDecls(customProperty, (declaration) => {
        found.push({ file, selector, property: declaration.prop, line })
      })
    })
  }
  return found
}

/** Tables in a view's markup that do not pass the required name. */
export function unnamedTables(source: string) {
  return [...source.matchAll(tableTag)].filter(
    ([, attributes]) => !namedAttribute.test(attributes ?? ''),
  ).length
}

export function viewSources(directory: string) {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .sort()
    .map((name) => ({
      file: name,
      source: readFileSync(join(directory, name), 'utf8'),
    }))
}

export function unexplained(all: Finding[], exceptions: Exception[]) {
  return all.filter(
    ({ file, selector }) =>
      !exceptions.some(
        (entry) => entry.file === file && entry.selector === selector,
      ),
  )
}

export function unused(all: Finding[], exceptions: Exception[]) {
  return exceptions.filter(
    (entry) =>
      !all.some(
        ({ file, selector }) =>
          entry.file === file && entry.selector === selector,
      ),
  )
}
