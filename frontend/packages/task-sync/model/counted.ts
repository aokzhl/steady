/**
 * A number with its noun: `counted('задача', 'задачи', 'задач')` gives «1 задача», «3 задачи», «15 задач».
 * By hand, as Hermes on a phone has no `Intl.PluralRules`.
 */
export const counted =
  (one: string, few: string, many: string) =>
  (count: number): string => {
    const tens = count % 100
    const ones = count % 10
    if (ones === 1 && tens !== 11) return `${count} ${one}`
    return `${count} ${ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? few : many}`
  }
