import type { TemplateResult } from 'lit'

/** Widths in CSS pixels of the characters of the body text, which decide where a line breaks. */
const characterWidths: readonly (readonly [
  width: number,
  characters: string,
])[] = [
  [3.5, 'ijlI|'],
  [4, " .,:;/'!·\u00a0"],
  [5, 'ftr()[]{}'],
  [6.5, '1"*-'],
  [7.5, 'acekLJsvxyz7?'],
  [8, 'nouh_'],
  [9.2, 'ABKRUVXYZ'],
  [10.4, 'CDGHNOQw&'],
  [12.5, 'mM%@W'],
]
const usualWidth = 8.4
const widthOf = new Map(
  characterWidths.flatMap(([width, characters]) =>
    [...characters].map((character) => [character, width] as const),
  ),
)

/** The heights of a line of text and of one that holds a link, which has a minimum target size. */
const textLine = 19.6
export const linkLine = 24

const textExtent = (text: string) =>
  [...text].reduce(
    (sum, character) => sum + (widthOf.get(character) ?? usualWidth),
    0,
  )

interface Run {
  text: string
  link: boolean
}

/** A piece of the markup of a template: the start or end of a tag, or text. */
const markup = /<(?<name>\/?[\w-]+)|(?<end>>)|(?<text>[^<>]+)/gu

class TextReader {
  readonly lines: Run[][] = [[]]
  private tag = false
  private links = 0

  read(value: unknown): this {
    if (Array.isArray(value)) {
      for (const part of value) {
        this.read(part)
      }
    } else if (typeof value === 'string' || typeof value === 'number') {
      this.add(String(value))
    } else if (typeof value === 'object' && value && 'strings' in value) {
      this.template(value as TemplateResult)
    }
    return this
  }

  private template({ strings, values }: TemplateResult) {
    for (const [index, part] of strings.entries()) {
      for (const { groups } of part.matchAll(markup)) {
        this.piece(groups ?? {})
      }
      if (!this.tag) {
        this.read(values[index])
      }
    }
  }

  private piece({ name, end, text }: Record<string, string | undefined>) {
    if (name !== undefined) {
      this.tag = true
      this.opens(name)
    } else if (end !== undefined) {
      this.tag = false
    } else if (!this.tag && text !== undefined) {
      this.add(text.replaceAll(/[ \n]+/gu, ' '))
    }
  }

  private opens(name: string) {
    if (name === 'br') {
      this.lines.push([])
    }
    if (/^\/?(?:a|button)$/u.test(name)) {
      this.links += name.startsWith('/') ? -1 : 1
    }
  }

  private add(text: string) {
    this.lines.at(-1)?.push({ text, link: this.links > 0 })
  }
}

/** The parts of a line between which it may break, after a space or a hyphen. */
function words(runs: readonly Run[]) {
  const found: Run[] = []
  let open = false
  for (const { text, link } of runs) {
    for (const piece of text.split(/(?<=[ -])/u)) {
      const last = found.at(-1)
      if (open && last) {
        last.text += piece
        last.link ||= link
      } else {
        found.push({ text: piece, link })
      }
      open = !/[ -]$/u.test(piece)
    }
  }
  return found
}

function wrapped(runs: readonly Run[], width: number) {
  if (runs.length === 0) {
    return 0
  }
  const heights: number[] = [textLine]
  let used = 0
  for (const { text, link } of words(runs)) {
    const extent = textExtent(text.trimEnd())
    if (used > 0 && used + extent > width) {
      heights.push(textLine)
      used = 0
    }
    if (link) {
      heights[heights.length - 1] = linkLine
    }
    // A word longer than a line breaks anywhere.
    for (let rest = extent; rest > width; rest -= width) {
      heights.push(link ? linkLine : textLine)
      used -= width
    }
    used += textExtent(text)
  }
  return heights.reduce((sum, height) => sum + height, 0)
}

/** The height in CSS pixels of a text or template of text and links at a width, estimated from its characters. */
export function textHeight(content: unknown, width: number) {
  return new TextReader()
    .read(content)
    .lines.reduce((sum, runs) => sum + wrapped(runs, width), 0)
}

/** The width in CSS pixels of a text or template on one line. */
export function lineWidth(content: unknown) {
  return new TextReader()
    .read(content)
    .lines.flat()
    .reduce((sum, { text }) => sum + textExtent(text), 0)
}

/**
 * The height of parts that follow each other in lines and move to the next one as a whole where they do
 * not fit. A list among them that needs several lines keeps the parts after it off its last one.
 */
export function flowHeight(
  list: readonly unknown[],
  rest: readonly unknown[],
  width: number,
  gap: number,
) {
  let used = 0
  let height = 0
  for (const [index, part] of [...list, ...rest].entries()) {
    const extent = lineWidth(part)
    if (index === list.length && height > linkLine) {
      used = width
    }
    if (used > 0 && used + gap + extent <= width) {
      used += gap + extent
    } else {
      height += Math.max(linkLine, textHeight(part, width))
      used = extent
    }
  }
  return height
}
