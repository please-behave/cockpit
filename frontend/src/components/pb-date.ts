import { html, LitElement, type TemplateResult } from 'lit'
import './pb-tooltip'

const tick = 30_000
const dayLength = 86_400_000
const noBreakSpace = '\u00a0'

const fullDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'long',
  timeZone: 'UTC',
})

const calendarDate = /^\d{4}-\d{2}-\d{2}$/u

/** The day of a calendar date as a UTC timestamp, or undefined when the value is no valid date. */
function dayOf(value: string): number | undefined {
  if (!calendarDate.test(value)) {
    return undefined
  }
  const [year = 0, month = 0, day = 0] = value.split('-').map(Number)
  const timestamp = Date.UTC(year, month - 1, day)
  return new Date(timestamp).toISOString().startsWith(value)
    ? timestamp
    : undefined
}

function describeDays(days: number): string {
  if (days === 0) {
    return 'today'
  }
  if (Math.abs(days) === 1) {
    return days > 0 ? 'tomorrow' : 'yesterday'
  }
  return days > 0 ? `in ${days} days` : `${-days} days ago`
}

/**
 * The distance of a calendar date from today in whole days, such as "in 16 days". The day is compared in UTC,
 * the zone in which policy stages and waivers are defined (why:DEC-0046).
 */
function distanceFromToday(day: number, now: Date): string {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  )
  return describeDays(Math.round((day - today) / dayLength))
}

/** The full date in the viewer's locale. Every space is a non-breaking one, so the value stays on one line. */
function describeDate(day: number): string {
  return fullDate.format(day).replaceAll(' ', noBreakSpace)
}

/** A calendar date in full on one line, for text such as headings, statements and accessible names. */
export function reportDateText(value: string): string {
  const day = dayOf(value)
  return day === undefined ? value : describeDate(day)
}

export class CalendarDate extends LitElement {
  static override properties = {
    value: { type: String },
    plain: { type: Boolean },
  }

  declare value: string
  /** Shows the date alone, without its distance from today, as reports and charts compare days with each other. */
  declare plain: boolean
  private timer?: number

  constructor() {
    super()
    this.value = ''
    this.plain = false
  }

  override connectedCallback() {
    super.connectedCallback()
    this.timer = window.setInterval(() => this.requestUpdate(), tick)
  }

  override disconnectedCallback() {
    window.clearInterval(this.timer)
    super.disconnectedCallback()
  }

  override render() {
    const day = dayOf(this.value)
    if (day === undefined) {
      return html`<span>${this.value}</span>`
    }
    const date = describeDate(day)
    if (this.plain) {
      return html`<time datetime=${this.value}>${date}</time>`
    }
    return html`<pb-tooltip text-value .description=${distanceFromToday(day, new Date())} .visibleText=${date}><time datetime=${this.value}>${date}</time></pb-tooltip>`
  }
}

customElements.define('pb-date', CalendarDate)

/** A calendar date for use inside a template, with its distance from today in the popup. */
export function dateMarkup(value: string): TemplateResult {
  return html`<pb-date .value=${value}></pb-date>`
}

/** A calendar date of a report, chart or chart table: in full, without a distance from today. */
export function reportDateMarkup(value: string): TemplateResult {
  return html`<pb-date plain .value=${value}></pb-date>`
}

/** The distance of a calendar date from today, such as "in 16 days", for text that states it. */
export function distanceOf(value: string): string {
  const day = dayOf(value)
  return day === undefined ? '' : distanceFromToday(day, new Date())
}
