import { html, LitElement, type TemplateResult } from 'lit'
import './pb-tooltip'

const tick = 30_000
const dayLength = 86_400_000
const noBreakSpace = '\u00a0'

const fullDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'full',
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
 * A calendar date relative to today in whole days, such as "in 16 days". The day is compared in UTC,
 * the zone in which policy stages and waivers are defined (why:DEC-0046). Every space is
 * a non-breaking one, so the value stays on one line.
 */
function relativeDate(value: string, now: Date): string | undefined {
  const day = dayOf(value)
  if (day === undefined) {
    return undefined
  }
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  )
  return describeDays(Math.round((day - today) / dayLength)).replaceAll(
    ' ',
    noBreakSpace,
  )
}

/** The full date in the viewer's locale, for the popup. */
function describeDate(value: string): string {
  const day = dayOf(value)
  return day === undefined ? value : fullDate.format(day)
}

export class CalendarDate extends LitElement {
  static override properties = { value: { type: String } }

  declare value: string
  private timer?: number

  constructor() {
    super()
    this.value = ''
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
    const relative = relativeDate(this.value, new Date())
    if (relative === undefined) {
      return html`<span>${this.value}</span>`
    }
    return html`<pb-tooltip text-value .description=${describeDate(this.value)} .visibleText=${relative}><time datetime=${this.value}>${relative}</time></pb-tooltip>`
  }
}

customElements.define('pb-date', CalendarDate)

/** A calendar date for use inside a template. */
export function dateMarkup(value: string): TemplateResult {
  return html`<pb-date .value=${value}></pb-date>`
}
