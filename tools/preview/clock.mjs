/** The time base of the preview, its fixtures and the tests: a Monday at noon UTC. */
export const now = Date.parse('2026-12-21T12:00:00Z')

/** Lets the clock of the scope start at `now` and run on from there. */
export function pinClock(scope = globalThis) {
  const RealDate = scope.Date
  const offset = now - RealDate.now()
  const time = () => RealDate.now() + offset
  scope.Date = new Proxy(RealDate, {
    apply: () => new RealDate(time()).toString(),
    construct: (target, values, newTarget) =>
      Reflect.construct(
        target,
        values.length > 0 ? values : [time()],
        newTarget,
      ),
    get: (target, key) =>
      key === 'now' ? time : Reflect.get(target, key, target),
  })
}
