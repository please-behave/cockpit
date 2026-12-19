import { css, html, nothing, type TemplateResult } from 'lit'

export interface KnowledgeSection {
  label: string
  paragraph?: string | undefined
  items?: readonly (string | TemplateResult)[]
}

export const knowledgeStyles = css`
  @layer components {
    .knowledge {
      margin-block: var(--space-4);
    }
    .knowledge:last-child {
      margin-block-end: 0;
    }
    .knowledge > div + div {
      margin-block-start: var(--space-3);
    }
    .knowledge dd {
      margin-inline-start: 0;
    }
    .knowledge ul {
      margin-block: 0;
      padding-inline-start: var(--space-4);
    }
    @media (min-width: 40rem) {
      .knowledge > div {
        display: grid;
        grid-template-columns: 9rem minmax(0, 1fr);
        column-gap: var(--space-4);
        align-items: baseline;
      }
    }
  }
`

/** The knowledge of a registered rule or Rule Set; sections without content are left out, and an empty heading leaves the heading to the page. */
export function knowledgeDocument(
  sections: readonly KnowledgeSection[],
  heading = 'Knowledge',
) {
  const shown = sections.flatMap(({ label, paragraph, items = [] }) => {
    if (!paragraph && items.length === 0) {
      return []
    }
    const body =
      paragraph ?? html`<ul>${items.map((item) => html`<li>${item}</li>`)}</ul>`
    return [
      html`<div>
        <dt>${label}</dt>
        <dd class="plain-text">${body}</dd>
      </div>`,
    ]
  })
  return shown.length > 0
    ? html`${heading ? html`<h3>${heading}</h3>` : nothing}
        <dl class="knowledge definitions meta-terms">${shown}</dl>`
    : nothing
}
