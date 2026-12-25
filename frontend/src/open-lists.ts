import { html, nothing, type ReactiveControllerHost } from 'lit'
import { counted } from './line-breaks'
import { closedRows, shownRows } from './tile-layout'

/** The lists of a page that the reader opened in place; the others show their first rows. */
export class OpenLists {
  private readonly opened = new Set<string>()

  constructor(
    private readonly host: Pick<ReactiveControllerHost, 'requestUpdate'>,
  ) {}

  isOpen(list: string) {
    return this.opened.has(list)
  }

  /** How many of its `count` rows a list shows now. */
  rowsOf(list: string, count: number) {
    return this.isOpen(list) ? count : closedRows(count)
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
    first = closedRows(count),
  ) {
    return this.jointButton(list, [{ count, label, total }], first)
  }

  /** The button that ends a sentence of names with how many more there are, and shows them in place. */
  moreButton(list: string, count: number, label: string) {
    const text = this.isOpen(list) ? 'show fewer' : `and ${count}\u00a0more`
    return html`<button type="button" class="more" aria-label=${`${text} ${label}`}
      @click=${() => this.toggle(list)}>${text}</button>`
  }

  /** One button for lists that open and close together under one name. */
  jointButton(
    list: string,
    lists: readonly { count: number; label: string; total: number }[],
    first?: number,
  ) {
    const longer = lists.filter(
      ({ count }) => count > (first ?? closedRows(count)),
    )
    if (longer.length === 0) {
      return nothing
    }
    const text = this.isOpen(list)
      ? `First ${first ?? shownRows} ${longer.map(({ label }) => label).join(' and ')}`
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
