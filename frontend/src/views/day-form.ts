import { css, html, nothing } from 'lit'

/** The controls of a history, its period and the field that shows the page as of a past day. */
export const dayFormStyles = css`
  @layer components {
    .history-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      justify-content: space-between;
      gap: var(--space-3);
    }
    .as-of-form { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2); }
    .as-of-form .field { display: grid; gap: var(--space-1); }
    .as-of-form p { order: 1; flex-basis: 100%; margin-block: 0; }
  }
`

const dayProblem = 'Choose a day from the start of the history to yesterday.'

/** The calendar day before `today`. */
export const dayBefore = (today: string) =>
  new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10)

/** The days the field offers: from the first recorded day to yesterday; undefined without a history. */
export function pastDays(since: string | null | undefined, today: string) {
  return since ? { min: since, max: dayBefore(today) } : undefined
}

/** The chosen day of a submitted day form, or the problem to show, with the field focused. */
export function chosenDay(event: SubmitEvent) {
  event.preventDefault()
  const field = (event.currentTarget as HTMLFormElement).elements.namedItem(
    'on',
  ) as HTMLInputElement
  const { value, min, max } = field
  if (!value || value < min || value > max) {
    return { problem: dayProblem, field } as const
  }
  return { day: value } as const
}

/** "Show as of" with a date field from `min` to `max`; nothing when the range is empty. */
export function dayForm(
  range: { min: string; max: string } | undefined,
  value: string | undefined,
  problem: string | undefined,
  submit: (event: SubmitEvent) => void,
) {
  if (!range || range.min > range.max) {
    return nothing
  }
  return html`<form class="as-of-form" novalidate aria-label="Show as of a past day" @submit=${submit}>
    <label class="field">Show as of
      <input name="on" type="date" min=${range.min} max=${range.max} .value=${value ?? ''}
        aria-invalid=${problem ? 'true' : nothing}
        aria-describedby=${problem ? 'day-problem' : nothing}></label>
    ${problem ? html`<p id="day-problem" role="alert">${problem}</p>` : nothing}
    <button type="submit">Show</button>
  </form>`
}
