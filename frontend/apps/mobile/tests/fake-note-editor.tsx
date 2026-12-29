import { act, screen } from '@testing-library/react-native'
import { useImperativeHandle, useLayoutEffect, useState, type RefObject } from 'react'
import { TextInput } from 'react-native'
import type { EnrichedTextInputInstance, EnrichedTextInputProps } from 'react-native-enriched-html'

type Handlers = {
  [Name in 'onChangeState' | 'onChangeSelection']?: EnrichedTextInputProps[Name] | undefined
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const lineHtml = (line: string) => (line === '' ? '<br>' : `<p>${escape(line)}</p>`)

/**
 * Stands in for the native editor of the note, whose text Jest cannot type: a text field whose
 * lines become the HTML the native one gives. `commands` are the ones the toolbar sent it.
 */
export const noteEditor = {
  commands: [] as unknown[][],
  html: '',
  /** How `getHTML` answers: at once, with a failure, or once `answer` is called. */
  answers: 'now' as 'now' | 'failure' | 'late',
  late: [] as (() => void)[],
  answer: () => act(async () => noteEditor.late.splice(0).forEach((resolve) => resolve())),
  handlers: {} as Handlers,
  give: (_html: string) => {},
  reset() {
    noteEditor.commands = []
    noteEditor.answers = 'now'
    noteEditor.late = []
  },
  /** The user edits the note to what the native editor gives as `html`. */
  become: (html: string) => act(async () => noteEditor.give(html)),
  /** The editor tells that its caret stands at `at`. */
  caret: (at: number) =>
    act(async () => {
      const { onChangeSelection } = noteEditor.handlers
      onChangeSelection?.({
        nativeEvent: { start: at, end: at, text: '' },
      } as Parameters<NonNullable<typeof onChangeSelection>>[0])
    }),
  /** The user selects `text`, which has the formats of `state`. */
  select: (
    text: string,
    state: { bold?: boolean; backgroundColor?: string; link?: boolean } = {},
  ) =>
    act(async () => {
      const off = { isActive: false, isConflicting: false, isBlocking: false }
      const { onChangeSelection, onChangeState } = noteEditor.handlers
      onChangeSelection?.({
        nativeEvent: { start: 0, end: text.length, text },
      } as Parameters<NonNullable<typeof onChangeSelection>>[0])
      onChangeState?.({
        nativeEvent: {
          bold: { ...off, isActive: state.bold === true },
          link: { ...off, isActive: state.link === true },
          unorderedList: off,
          orderedList: off,
          customStyle: { backgroundColor: state.backgroundColor ?? '' },
        },
      } as Parameters<NonNullable<typeof onChangeState>>[0])
    }),
}

const plainText = (html: string) =>
  html
    .replace(/<\/(p|li)>|<br>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/\n$/, '')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')

export function EnrichedTextInput({
  ref,
  defaultValue = '',
  onChangeHtml,
  onChangeText,
  onChangeState,
  onChangeSelection,
  onFocus,
  onBlur,
  accessibilityLabel,
  placeholder,
}: EnrichedTextInputProps) {
  const [html, setHtml] = useState(defaultValue)
  function give(next: string) {
    noteEditor.html = next
    setHtml(next)
    type Event<Handler extends (event: never) => void> = Parameters<Handler>[0]
    onChangeText?.({ nativeEvent: { value: plainText(next) } } as Event<
      NonNullable<typeof onChangeText>
    >)
    onChangeHtml?.({ nativeEvent: { value: next } } as Event<NonNullable<typeof onChangeHtml>>)
  }
  useLayoutEffect(() => {
    noteEditor.html = html
    noteEditor.handlers = { onChangeState, onChangeSelection }
    noteEditor.give = give
  })
  const command =
    (name: string) =>
    (...args: unknown[]) =>
      void noteEditor.commands.push([name, ...args])
  useImperativeHandle(
    ref as RefObject<EnrichedTextInputInstance>,
    () => {
      const instance: Partial<EnrichedTextInputInstance> = {
        focus: command('focus'),
        blur: () => {},
        getHTML() {
          const { html, answers } = noteEditor
          if (answers === 'failure') return Promise.reject(new Error('Failed to parse HTML'))
          if (answers === 'now') return Promise.resolve(html)
          return new Promise((resolve) => noteEditor.late.push(() => resolve(html)))
        },
        setValue(next) {
          noteEditor.commands.push(['setValue', next])
          noteEditor.give(next)
        },
        setSelection: command('setSelection'),
        setLink: command('setLink'),
        removeLink: command('removeLink'),
        setStyle: command('setStyle'),
        toggleBold: command('toggleBold'),
        toggleUnorderedList: command('toggleUnorderedList'),
        toggleOrderedList: command('toggleOrderedList'),
      }
      return instance as EnrichedTextInputInstance
    },
    [],
  )
  return (
    <TextInput
      multiline
      accessibilityLabel={accessibilityLabel}
      placeholder={placeholder}
      value={plainText(html)}
      onChangeText={(text) =>
        noteEditor.give(
          `<html>${text === '' ? '' : text.split('\n').map(lineHtml).join('')}</html>`,
        )
      }
      onFocus={onFocus as undefined}
      onBlur={onBlur as undefined}
    />
  )
}

/** The field of the note while it is edited. */
export const noteInput = () => screen.getByLabelText('Заметка')
