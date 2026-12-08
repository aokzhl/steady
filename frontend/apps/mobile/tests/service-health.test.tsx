import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react-native'

import { ServiceHealth } from '../src/service-health'

const ssoUrl = new URL(
  '/health/ready',
  process.env.EXPO_PUBLIC_STEADY_SSO_ORIGIN ?? 'http://localhost:8001',
).href
const focusUrl = new URL(
  '/health/ready',
  process.env.EXPO_PUBLIC_STEADY_FOCUS_ORIGIN ?? 'http://localhost:8002',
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
