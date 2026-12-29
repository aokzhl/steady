import { expect, test, vi } from 'vitest'
import { SidePanel } from './side-panel'

test('⌘J shows the Assistant and closes it, also from behind the details', () => {
  const panel = new SidePanel()
  expect([panel.isAssistantOpen, panel.isAssistantShown]).toEqual([false, false])
  panel.toggleAssistant()
  expect([panel.isAssistantOpen, panel.isAssistantShown]).toEqual([true, true])
  panel.bringDetailsForward()
  expect([panel.isAssistantOpen, panel.isAssistantShown]).toEqual([true, false])
  panel.toggleAssistant()
  expect(panel.isAssistantShown).toBe(true)
  panel.toggleAssistant()
  expect([panel.isAssistantOpen, panel.isAssistantShown]).toEqual([false, false])
})

test('once there are no details any more, the open Assistant is back', () => {
  const panel = new SidePanel()
  panel.toggleAssistant()
  panel.bringDetailsForward()
  const asked = panel.focusRequest
  panel.detailsGone()
  expect(panel.isAssistantShown).toBe(true)
  // Nobody asked to type to it.
  expect(panel.focusRequest).toBe(asked)
  // A closed one stays closed.
  panel.closeAssistant()
  panel.bringDetailsForward()
  panel.detailsGone()
  expect(panel.isAssistantOpen).toBe(false)
})

test('«Детали» opens what the page has to show, and nothing without it', () => {
  const panel = new SidePanel()
  panel.toggleAssistant()
  expect(panel.hasDetails).toBe(false)
  const open = vi.fn()
  panel.offerDetails(open)
  expect(panel.hasDetails).toBe(true)
  panel.chooseDetails()
  expect(open).toHaveBeenCalledOnce()
  expect(panel.isAssistantShown).toBe(false)
  panel.offerDetails(null)
  expect(panel.hasDetails).toBe(false)
})
