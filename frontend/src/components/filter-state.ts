const termSeparator = /\s+/u

export interface FilterChip {
  key: string
  value: string
}

export interface FilterField {
  key: string
  fixed?: readonly string[]
  values?: readonly string[]
  preset?: readonly string[]
  /** The greatest number of values; a further one replaces the oldest. */
  max?: number
  label?: (value: string) => string
}

export interface FilterState {
  query: string
  chips: FilterChip[]
}

export interface FilterChange {
  search: string
  history: 'push' | 'replace'
}

export function readFilters(
  search: string,
  fields: readonly FilterField[],
): FilterState {
  const params = new URLSearchParams(search)
  const declared = new Set(fields.map(({ key }) => key))
  const chips: FilterChip[] = []
  for (const { key, preset } of fields) {
    if (!params.has(key)) {
      chips.push(...(preset ?? []).map((value) => ({ key, value })))
    }
  }
  for (const [key, value] of params) {
    if (
      value &&
      declared.has(key) &&
      !chips.some((chip) => chip.key === key && chip.value === value)
    ) {
      chips.push({ key, value })
    }
  }
  return { query: params.get('q') ?? '', chips: capped(chips, fields) }
}

function capped(chips: FilterChip[], fields: readonly FilterField[]) {
  return fields.reduce((kept, { key, max = Number.POSITIVE_INFINITY }) => {
    const values = kept.filter((chip) => chip.key === key)
    const dropped = new Set(values.slice(0, Math.max(0, values.length - max)))
    return kept.filter((chip) => !dropped.has(chip))
  }, chips)
}

export function writeFilters(
  search: string,
  fields: readonly FilterField[],
  { query, chips: unbounded }: FilterState,
) {
  const chips = capped(unbounded, fields)
  const params = new URLSearchParams(search)
  params.delete('q')
  if (query) {
    params.set('q', query)
  }

  const explicit = new Set<string>()
  for (const { key, preset = [] } of fields) {
    params.delete(key)
    const values = filterValues(chips, key)
    if (
      values.length !== preset.length ||
      values.some((value, index) => value !== preset[index])
    ) {
      explicit.add(key)
      if (values.length === 0) {
        params.set(key, '')
      }
    }
  }
  for (const { key, value } of chips) {
    if (explicit.has(key)) {
      params.append(key, value)
    }
  }
  const encoded = params.toString()
  return encoded ? `?${encoded}` : ''
}

export function filterValues(chips: readonly FilterChip[], key: string) {
  return chips.filter((chip) => chip.key === key).map((chip) => chip.value)
}

export function matchesFilter(values: readonly string[], value: string) {
  return values.length === 0 || values.includes(value)
}

export function searchTerms(query: string) {
  return query.toLowerCase().trim().split(termSeparator).filter(Boolean)
}

function addFilter(
  search: string,
  fields: readonly FilterField[],
  chip: FilterChip,
) {
  const state = readFilters(search, fields)
  if (
    !state.chips.some(
      ({ key, value }) => key === chip.key && value === chip.value,
    )
  ) {
    state.chips.push(chip)
  }
  return writeFilters(search, fields, state)
}

function filterAdded(
  search: string,
  fields: readonly FilterField[],
  chip: FilterChip,
): FilterChange | undefined {
  const next = addFilter(search, fields, chip)
  return next === search ? undefined : { search: next, history: 'push' }
}

export function dispatchAddedFilter(
  target: EventTarget,
  search: string,
  fields: readonly FilterField[],
  event: Event,
) {
  const change = filterAdded(
    search,
    fields,
    (event as CustomEvent<FilterChip>).detail,
  )
  if (change) {
    target.dispatchEvent(
      new CustomEvent<FilterChange>('filter-change', {
        detail: change,
        bubbles: true,
        composed: true,
      }),
    )
  }
}

/** Asks the router to show the query of the page, with a history entry unless it replaces the address; the router adds the scope. */
export function dispatchAddressChange(
  target: EventTarget,
  search: string,
  history: FilterChange['history'] = 'push',
) {
  target.dispatchEvent(
    new CustomEvent<FilterChange>('filter-change', {
      detail: { search, history },
      bubbles: true,
      composed: true,
    }),
  )
}
