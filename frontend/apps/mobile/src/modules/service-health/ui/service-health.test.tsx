import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react-native'

import { useIsFocused } from 'expo-router'

import { ServiceHealth } from './service-health'

jest.mock('expo-router', () => ({ useIsFocused: jest.fn() }))
beforeEach(() => jest.mocked(useIsFocused).mockReturnValue(true))

const ssoUrl = new URL(
  'health/ready',
  (process.env.EXPO_PUBLIC_STEADY_SSO_ORIGIN ?? 'http://localhost:8001').replace(/\/?$/, '/'),
).href
const focusUrl = new URL(
  'health/ready',
  (process.env.EXPO_PUBLIC_STEADY_FOCUS_ORIGIN ?? 'http://localhost:8002').replace(/\/?$/, '/'),
).href

afterEach(() => jest.restoreAllMocks())
jest.setTimeout(15_000)

function renderServiceHealth() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <ServiceHealth />
    </QueryClientProvider>,
  )
}

test('shows readiness for both services independently', async () => {
  const fetchReadiness = jest.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      ({
        ok: true,
        json: async () => ({ status: 'ready' }),
      }) as Response,
  )

  await renderServiceHealth()

  await waitFor(() => {
    expect(screen.getByTestId('sso-status')).toHaveTextContent('Доступен')
    expect(screen.getByTestId('focus-status')).toHaveTextContent('Доступен')
  })
  expect(fetchReadiness).toHaveBeenCalledWith(ssoUrl, expect.anything())
  expect(fetchReadiness).toHaveBeenCalledWith(focusUrl, expect.anything())
})

test('keeps sso ready when the request to Focus fails', async () => {
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (url === focusUrl) throw new TypeError('Network request failed')
    return { ok: true, json: async () => ({ status: 'ready' }) } as Response
  })

  await renderServiceHealth()

  expect(await screen.findByText('Доступен')).toHaveProp('testID', 'sso-status')
  expect(await screen.findByText('Недоступен')).toHaveProp('testID', 'focus-status')
})

test('a shared proxy receives separate sso and Focus readiness requests', async () => {
  const env = jest.replaceProperty(process, 'env', {
    ...process.env,
    EXPO_PUBLIC_STEADY_SSO_ORIGIN: 'https://steady.example/sso',
    EXPO_PUBLIC_STEADY_FOCUS_ORIGIN: 'https://steady.example/focus/',
  })
  const fetchReadiness = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ status: 'ready' }))
  const client = new QueryClient()
  try {
    await jest.isolateModulesAsync(async () => {
      const { serviceReadinessOptions } = jest.requireActual<
        typeof import('../model/service-readiness')
      >('../model/service-readiness')
      await client.fetchQuery(serviceReadinessOptions('sso'))
      await client.fetchQuery(serviceReadinessOptions('focus'))
    })
    expect(fetchReadiness.mock.calls.map(([url]) => url)).toEqual([
      'https://steady.example/sso/health/ready',
      'https://steady.example/focus/health/ready',
    ])
  } finally {
    client.clear()
    env.restore()
  }
})

test('readiness polling stops when the route blurs and resumes on return', async () => {
  jest.useFakeTimers()
  const fetchReadiness = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ status: 'ready' }))
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  const view = () => (
    <QueryClientProvider client={client}>
      <ServiceHealth />
    </QueryClientProvider>
  )
  try {
    await render(view())
    expect(fetchReadiness).toHaveBeenCalledTimes(2)
    await act(() => jest.advanceTimersByTimeAsync(2000))
    expect(fetchReadiness).toHaveBeenCalledTimes(4)
    jest.mocked(useIsFocused).mockReturnValue(false)
    await screen.rerender(view())
    await act(() => jest.advanceTimersByTimeAsync(6000))
    expect(fetchReadiness).toHaveBeenCalledTimes(4)
    jest.mocked(useIsFocused).mockReturnValue(true)
    await screen.rerender(view())
    expect(fetchReadiness).toHaveBeenCalledTimes(6)
  } finally {
    await screen.unmount()
    client.clear()
    jest.useRealTimers()
  }
})
