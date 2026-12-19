import { html, nothing, type TemplateResult } from 'lit'

/** A problem of the form: beside its field when it names one, else an alert inside the dialog. */
export interface DialogProblem {
  message: string
  /** The id of the field the problem belongs to. */
  field?: string
}

export interface FormDialog {
  /** The id of the dialog; its heading and problem ids derive from it. */
  id: string
  title: string
  /** Names the confirming action, such as "Save monitoring" or "Unbind policy". */
  submitLabel: string
  /** Marks the confirming action as one that removes something. */
  destructive?: boolean
  saving: boolean
  problem: DialogProblem | undefined
  content: TemplateResult
  submit: (event: SubmitEvent) => void
  closed: () => void
}

/**
 * The shared dialog block: a modal form with a heading, its fields, one alert for a refused or failed
 * write, the confirming action it names and Cancel. Escape and Cancel close it without a change.
 */
export function formDialog({
  id,
  title,
  submitLabel,
  destructive = false,
  saving,
  problem,
  content,
  submit,
  closed,
}: FormDialog) {
  return html`<dialog id=${id} aria-labelledby=${`${id}-title`} @close=${closed}>
    <form novalidate @submit=${submit}>
      <h2 id=${`${id}-title`}>${title}</h2>
      ${content}
      ${
        problem && problem.field === undefined
          ? html`<p id=${`${id}-alert`} role="alert">${problem.message}</p>`
          : nothing
      }
      <div class="actions">
        <button type="submit" class=${destructive ? 'destructive' : nothing}
          ?disabled=${saving}>${submitLabel}</button>
        <button type="button" @click=${(event: Event) =>
          (event.currentTarget as HTMLElement)
            .closest('dialog')
            ?.close()}>Cancel</button>
      </div>
    </form>
  </dialog>`
}

/** The attributes and message of a field that the problem names. */
export function fieldProblem(
  problem: DialogProblem | undefined,
  field: string,
) {
  const own = problem?.field === field ? problem : undefined
  return {
    invalid: own ? 'true' : 'false',
    describedBy: own ? `${field}-problem` : undefined,
    message: own
      ? html`<p id=${`${field}-problem`} class="problem">${own.message}</p>`
      : nothing,
  }
}
