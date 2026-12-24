import { css, html, LitElement } from 'lit'
import { linkStyles } from '../styles/links'
import { keepTogether } from '../line-breaks'
import './pb-tooltip'
import { scoped } from '../scope'

const localTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

/** The long date of a sentence that names other dates in the long form, with the time. */
const longLocalTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'long',
  timeStyle: 'medium',
})

const zonedTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'long',
})

const sourceFraction =
  /T\d{2}:\d{2}:\d{2}(?<fraction>\.\d+)(?:Z|[+-]\d{2}:?\d{2})$/iu
const isoFraction = /\.\d{3}Z$/u

/** The time as a sentence gives it, for text that no element can render. */
export const longTimeText = (date: Date) => longLocalTime.format(date)

export function describeTime(date: Date, value?: string) {
  // Date only retains milliseconds. Keep the source's fractional seconds in UTC.
  const fraction = value?.match(sourceFraction)?.groups?.fraction
  const iso = date.toISOString()
  const utc = fraction ? iso.replace(isoFraction, `${fraction}Z`) : iso
  return `${zonedTime.format(date)} · ${utc} (UTC)`
}

export class CockpitTime extends LitElement {
  static override properties = {
    value: { type: String },
    href: { type: String },
    long: { type: Boolean },
  }

  static override styles = css`
    ${linkStyles}

    @layer components {
      :host {
        overflow-wrap: anywhere;
      }
    }
  `

  declare value: string
  declare href: string
  declare long: boolean

  constructor() {
    super()
    this.value = ''
    this.href = ''
    this.long = false
  }

  override render() {
    const date = new Date(this.value)
    if (Number.isNaN(date.getTime())) {
      return this.href
        ? html`<a data-route href=${scoped(this.href)}>${this.value}</a>`
        : html`<span>${this.value}</span>`
    }

    const time = html`<time datetime=${this.value}>${keepTogether((this.long ? longLocalTime : localTime).format(date))}</time>`
    const description = describeTime(date, this.value)
    if (this.href) {
      return html`<pb-tooltip external-trigger .description=${description}>
        <a data-route href=${scoped(this.href)} aria-description=${description}>${time}</a></pb-tooltip>`
    }
    return html`<pb-tooltip .description=${description}>${time}</pb-tooltip>`
  }
}

customElements.define('pb-time', CockpitTime)
