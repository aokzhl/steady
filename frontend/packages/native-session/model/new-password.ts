/**
 * Why sso would refuse `password` as a new one, or null. Sign-in takes shorter ones: accounts
 * from before the rule have them. sso counts characters, not UTF-16 units.
 */
export function newPasswordProblem(password: string): 'short' | 'long' | null {
  const { length } = Array.from(password)
  return length < 8 ? 'short' : length > 1024 ? 'long' : null
}
