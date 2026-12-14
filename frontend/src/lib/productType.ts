import { foldUpper } from './text'

const squash = (text: string) => foldUpper(text).replace(/[^A-Z0-9]/g, '')

/**
 * The product type an item name mentions, e.g. "SAMPLE MR KIM 9-3_DUKE_HANG TAG_1" → Hangtag.
 * A type is mentioned by its full name ("HEAT TRANSFER", spaces and accents ignored) or by its
 * first word when that word is distinctive ("RUBAN", "SATIN", "WOVEN"). Returns null when no
 * type, or more than one, is mentioned: then the person chooses.
 */
export function detectProductType<T extends { name: string; isActive: boolean }>(itemName: string, types: readonly T[]): T | null {
  const text = squash(itemName)
  if (!text) return null
  const active = types.filter((type) => type.isActive)
  const firstWords = active.map((type) => squash(type.name.split(/\s+/)[0] ?? ''))
  const found = active.filter((type, index) => {
    const first = firstWords[index]!
    const distinctive = first.length >= 5 && firstWords.filter((word) => word === first).length === 1
    return text.includes(squash(type.name)) || (distinctive && text.includes(first))
  })
  return found.length === 1 ? found[0]! : null
}
