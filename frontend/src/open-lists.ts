import { html, nothing, type ReactiveControllerHost } from 'lit'
import { shownRows } from './tile-layout'

/** The lists of a page that the reader opened in place; the others show their first rows. */
export class OpenLists {
  private readonly opened = new Set<string>()

  constructor(
    private readonly host: Pick<ReactiveControllerHost, 'requestUpdate'>,
  ) {}

  /** How many rows a list shows now. */
  rowsOf(list: string) {
    return this.opened.has(list) ? Number.POSITIVE_INFINITY : shownRows
  }

  private toggle(list: string) {
    if (!this.opened.delete(list)) {
      this.opened.add(list)
    }
    this.host.requestUpdate()
  }

  /**
   * The button that shows all rows of a list in place, or its first ones again. `total` is how many
   * there are where the list holds only some of them.
   */
  button(list: string, count: number, label: string, total = count) {
    if (count <= shownRows) {
      return nothing
    }
    const all = total > count ? `${count} of ${total}` : `All ${count}`
    return html`<p class="see-all"><button type="button" id=${`all-${list}`}
      @click=${() => this.toggle(list)}>${this.opened.has(list) ? `First ${shownRows}` : all} ${label}</button></p>`
  }
}
