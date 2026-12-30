import { spacing, typography } from '@/shared/ui/theme'

/** The letters of the chat: what is said in it, and what is told of it in smaller ones. */
export const said = { fontSize: typography.body.size + 1, lineHeight: 22 }
export const told = { fontSize: typography.label.size, lineHeight: typography.label.lineHeight }

/** The heading of an empty chat and of the question for the consent. */
export const heading = (color: string) => ({
  color,
  fontSize: typography.heading.size,
  lineHeight: typography.heading.lineHeight,
  fontWeight: '600' as const,
  letterSpacing: -0.57,
})

/** Larger than this «Ассистенту» would break inside the word. */
export const largestHeading = 2.2

/** From this size of the letters a button beside a text would leave it a few letters in a line. */
export const largeLetters = 1.3

/** The room between the chat and the edges of the screen. */
export const chatMargin = spacing['space-4']
