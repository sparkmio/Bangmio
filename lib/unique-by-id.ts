/** Keep the first record for each real identifier, including number/string equivalents. */
export function uniqueById<T>(items: T[], getId: (item: T) => unknown): T[] {
  const seen = new Set<string>()
  return items.filter(item => {
    const value = getId(item)
    if (typeof value !== 'string' && typeof value !== 'number') return false
    const id = String(value).trim()
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}
