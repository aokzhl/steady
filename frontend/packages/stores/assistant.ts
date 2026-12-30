// The chat with the Assistant, apart from the other stores: only it needs the package `ai`.
export type {
  Access,
  Answered,
  AskedChoice,
  AskedReply,
  AskedScreen,
  AssistantApi,
  CallResult,
  ChatReading,
  ConsentText,
  FunctionCall,
  Limit,
  OpenedCall,
  PastChat,
  ProposalDecision,
  ReadNote,
  Refusal,
  ReplyEnding,
  ReplyUpdate,
  Seen,
  ShownReport,
  ShownResult,
  StoredChat,
} from './model/assistant/assistant-api.ts'
export {
  AssistantChat,
  type Activity,
  type Blocked,
  type Turn,
  type UnsentMessage,
} from './model/assistant/assistant-chat.ts'
export {
  Assistant,
  NotDone,
  type Failure,
  type RememberedAssistant,
} from './model/assistant/assistant.ts'
export { longestMessage } from './model/assistant/assistant-api.ts'
export { SeenContext } from './model/assistant/seen-context.ts'
export type {
  CardStatus,
  Proposal,
  ProposedEntry,
  ProposedItem,
  ProposedSubtask,
  ProposedTaskItem,
} from './model/assistant/proposal.ts'
// What every client tells of the chat in the same words, and how it reads an answer.
export {
  blockedReason,
  chatsOutcome,
  doingWords,
  foundNoteWords,
  interruptedWords,
  seenWords,
  unopenedReason,
} from './model/assistant/chat-words.ts'
export {
  cardStanding,
  shownEntries,
  shownTasks,
  takenInCard,
  type CardStanding,
} from './model/assistant/card-standing.ts'
export {
  busyWarning,
  cancelledWords,
  cardAside,
  cardNames,
  cardProblem,
  cardSize,
  catalogNames,
  goesTooWords,
  isDangerous,
  knowsBefore,
  notesWarning,
  ofAllDays,
  repeatNote,
} from './model/assistant/card-words.ts'
export { answerOrder, type AnswerPart } from './model/assistant/answer-order.ts'
export { examples, moveOverdue } from './model/assistant/examples.ts'
export { failureOf, failureReason } from './model/assistant/failure-reason.ts'
export { fullAddress, replyBlocks, type ReplyBlock } from './model/assistant/reply-blocks.ts'
