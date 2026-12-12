function parts(version: string) {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number)
  return [major, minor, patch] as const
}

/** Numeric order of `A.B` and `A.B.C` versions; a missing patch counts as 0. */
export function compareVersions(left: string, right: string) {
  const [a, b] = [parts(left), parts(right)]
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

export function newestVersion<T extends { version: string }>(
  versions: readonly T[] | undefined,
) {
  return versions?.reduce<T | undefined>(
    (newest, version) =>
      !newest || compareVersions(version.version, newest.version) > 0
        ? version
        : newest,
    undefined,
  )
}
