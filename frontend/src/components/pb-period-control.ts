import { html, LitElement } from 'lit'
import { type PeriodDays, periods } from '../period'
import './pb-option-group'

/** Chooses the period of every history on a page; a choice dispatches `period-select` with its days. */
export class PeriodControl extends LitElement {
  static override properties = {
    value: { type: Number },
  }

  declare value: PeriodDays

  constructor() {
    super()
    this.value = periods[0]
    this.addEventListener('option-select', (event) => {
      event.stopPropagation()
      this.dispatchEvent(
        new CustomEvent<PeriodDays>('period-select', {
          detail: Number((event as CustomEvent<string>).detail) as PeriodDays,
          bubbles: true,
          composed: true,
        }),
      )
    })
  }

  override render() {
    return html`<pb-option-group label="Period" .value=${String(this.value)}
      .options=${periods.map((days) => ({ value: String(days), label: `${days} days` }))}></pb-option-group>`
  }
}

customElements.define('pb-period-control', PeriodControl)
