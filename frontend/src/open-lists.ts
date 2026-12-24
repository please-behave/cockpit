import { html, nothing, type ReactiveControllerHost } from 'lit'
import { counted } from './line-breaks'
import { shownRows } from './tile-layout'

/** The lists of a page that the reader opened in place; the others show their first rows. */
export class OpenLists {
  private readonly opened = new Set<string>()

  constructor(
    private readonly host: Pick<ReactiveControllerHost, 'requestUpdate'>,
  ) {}

  isOpen(list: string) {
    return this.opened.has(list)
  }

  /** How many rows a list shows now. */
  rowsOf(list: string) {
    return this.isOpen(list) ? Number.POSITIVE_INFINITY : shownRows
  }

  private toggle(list: string) {
    if (!this.opened.delete(list)) {
      this.opened.add(list)
    }
    this.host.requestUpdate()
  }

  /**
   * The button that shows all rows of a list in place, or its first ones again. `total` is how many
   * there are where the list holds only some of them, `first` how many it shows when closed.
   */
  button(
    list: string,
    count: number,
    label: string,
    total = count,
    first: number = shownRows,
  ) {
    return this.jointButton(list, [{ count, label, total }], first)
  }

  /** One button for lists that open and close together under one name. */
  jointButton(
    list: string,
    lists: readonly { count: number; label: string; total: number }[],
    first: number = shownRows,
  ) {
    const longer = lists.filter(({ count }) => count > first)
    if (longer.length === 0) {
      return nothing
    }
    const text = this.isOpen(list)
      ? `First ${first} ${longer.map(({ label }) => label).join(' and ')}`
      : longer
          .map(({ count, label, total }) =>
            total > count
              ? `${count} of ${counted(total, label)}`
              : `All ${counted(count, label)}`,
          )
          .join(' and ')
    return html`<p class="see-all"><button type="button" id=${`all-${list}`}
      @click=${() => this.toggle(list)}>${text}</button></p>`
  }
}
