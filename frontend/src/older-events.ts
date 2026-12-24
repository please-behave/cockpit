/**
 * The older events of a list that the reader loaded, after its first events were read again: new events move the
 * former first ones behind them. Without an event in common the lists may have a gap, so the older ones are dropped.
 */
export function keptOlder<Event extends { id: string }>(
  first: readonly Event[],
  previous: readonly Event[],
  older: readonly Event[] | undefined,
): Event[] | undefined {
  if (!older) {
    return undefined
  }
  const read = new Set(first.map(({ id }) => id))
  const shown = [...previous, ...older]
  return shown.some(({ id }) => read.has(id))
    ? shown.filter(({ id }) => !read.has(id))
    : undefined
}
