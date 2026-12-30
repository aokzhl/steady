import { useEffect, useRef, useState, type Ref } from 'react'
import {
  TextInput,
  type HostInstance,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native'
import { useReveal } from '@/shared/lib/reveal'
import { useIsInWindow } from './window'

type InputProps = TextInputProps & { ref?: Ref<TextInputInstance> }

/**
 * A `TextInput` for any place; see `WindowInput` for what it takes in a window. With the focus it comes into
 * view, also as the keyboard comes over it.
 */
export function Input({ onFocus, onBlur, ...props }: InputProps) {
  const reveal = useReveal()
  const focused = useRef<HostInstance | null>(null)
  useEffect(() => {
    if (!focused.current) return
    const frame = requestAnimationFrame(() => reveal(focused))
    return () => cancelAnimationFrame(frame)
  }, [reveal])
  // The system tells nothing of a field that goes away with the focus, as with the card it is in.
  useEffect(
    () => () => {
      focused.current = null
    },
    [],
  )
  const field: InputProps = {
    ...props,
    onFocus(event) {
      focused.current = (event?.currentTarget ?? null) as HostInstance | null
      requestAnimationFrame(() => reveal(focused))
      onFocus?.(event)
    },
    onBlur(event) {
      focused.current = null
      onBlur?.(event)
    },
  }
  // Neither changes while the field is there.
  return useIsInWindow() && props.value !== undefined ? (
    <WindowInput {...field} value={props.value} />
  ) : (
    <TextInput {...field} />
  )
}

/**
 * A `TextInput` that keeps what is typed until its owner has it. A `Window` draws what its owner tells
 * a moment after the field has drawn itself, and React Native would put the previous value back in
 * between and lose the letter.
 */
function WindowInput({ value, onChangeText, ...props }: InputProps & { value: string }) {
  const [shown, setShown] = useState({ given: value, text: value })
  if (shown.given !== value) setShown({ given: value, text: value })
  const given = useRef(value)
  useEffect(() => {
    given.current = value
  }, [value])
  useEffect(() => {
    if (shown.text === given.current) return
    // The owner has had its time to take the text: what it did not take is not there.
    const frame = requestAnimationFrame(() =>
      setShown((last) =>
        last === shown && last.text !== given.current
          ? { given: given.current, text: given.current }
          : last,
      ),
    )
    return () => cancelAnimationFrame(frame)
  }, [shown])
  return (
    <TextInput
      {...props}
      value={shown.text}
      onChangeText={(text) => {
        setShown({ given: value, text })
        onChangeText?.(text)
      }}
    />
  )
}
