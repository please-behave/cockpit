import { html, nothing, type TemplateResult } from 'lit'

/** A closed part of a page whose summary names its most important number; an address that names a block inside opens it. */
export function fold(
  id: string,
  title: string,
  detail: string | TemplateResult | undefined,
  content: unknown,
  open = false,
) {
  return html`<details id=${id} class="fold" ?open=${open}>
    <summary>${title}${detail === undefined ? nothing : html` <span class="muted">· ${detail}</span>`}</summary>
    ${content}
  </details>`
}
