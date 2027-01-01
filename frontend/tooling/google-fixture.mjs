import { createHash, randomUUID } from 'node:crypto'

/**
 * sso for the sign-in through Google in the checks of the Mac and of the phones: the answers of the contract,
 * without Google. `page` is where the browser is sent to, and `googleReturns` the person there: it gives the
 * address the browser opens Steady with, `returnAddress` with a code.
 */
export function createGoogleFixture({
  accounts,
  logins,
  letters,
  issue,
  ownerOf,
  closeOthers,
  page,
  returnAddress,
}) {
  /** The Google of an account, by the id of the account. */
  const links = new Map()
  const codes = new Map()
  const pendings = new Map()
  let started = null
  let isSetUp = true
  let isOffline = false

  const emailCode = '246810'
  const refuse = (json, status, detail) => json(status, { detail })
  const accountOf = (google) =>
    accounts.find(({ id }) => links.get(id) === google) ??
    accounts.find(({ email }) => email === google)
  const signedIn = (account, linked) => ({ outcome: 'signed_in', tokens: issue(account), linked })
  const unfinished = (outcome, sign) => {
    const pending = randomUUID()
    pendings.set(pending, sign)
    return { outcome, pending, email: sign.email, expires_in: 1800 }
  }

  /** What sso makes of a Google whose email is proved. */
  function settle(json, sign) {
    const { email } = sign
    const account = accountOf(email)
    if (!account) return json(200, unfinished('account_missing', sign))
    const linked = links.get(account.id)
    if (linked && linked !== email) return refuse(json, 409, 'account_has_other_link')
    links.set(account.id, email)
    json(200, signedIn(account, !linked))
  }
  function link(json, account, email, done) {
    const owner = accounts.find(({ id }) => links.get(id) === email)
    if (owner && owner.id !== account.id) return refuse(json, 409, 'linked_to_other_account')
    if (!owner && links.has(account.id)) return refuse(json, 409, 'account_has_other_link')
    links.set(account.id, email)
    done()
  }

  const routes = {
    '/sign-in/google/start'(body, json) {
      if (!isSetUp) return refuse(json, 503, 'provider_unavailable')
      started = { challenge: body.code_challenge, account: null }
      json(200, { authorization_url: page, expires_in: 900 })
    },
    '/account/sign-in-methods/google/start'(body, json) {
      const account = ownerOf(body.refresh_token)
      if (!account) return refuse(json, 401, 'session_ended')
      started = { challenge: body.code_challenge, account }
      json(200, { authorization_url: page, expires_in: 900 })
    },
    '/sign-in/result'(body, json) {
      const sign = codes.get(body.code)
      const challenge = createHash('sha256').update(body.code_verifier).digest('base64url')
      if (!sign || sign.challenge !== challenge) return refuse(json, 400, 'invalid_sign_in')
      codes.delete(body.code)
      if (sign.refusal) return refuse(json, 409, sign.refusal)
      if (sign.account)
        return link(json, sign.account, sign.email, () => json(200, { outcome: 'linked' }))
      if (!sign.vouches) return json(200, unfinished('email_code_required', sign))
      settle(json, sign)
    },
    '/sign-in/email-code'(body, json, res) {
      const sign = pendings.get(body.pending)
      if (!sign) return refuse(json, 400, 'invalid_sign_in')
      letters.push({ purpose: 'google', email: sign.email, code: emailCode })
      res.writeHead(202).end()
    },
    '/sign-in/email-code/confirmation'(body, json) {
      const sign = pendings.get(body.pending)
      if (!sign) return refuse(json, 400, 'invalid_sign_in')
      if (body.code !== emailCode) return refuse(json, 400, 'wrong_code')
      settle(json, sign)
    },
    '/sign-in/account'(body, json) {
      const sign = pendings.get(body.pending)
      if (!sign) return refuse(json, 400, 'invalid_sign_in')
      pendings.delete(body.pending)
      const account = { id: randomUUID(), email: sign.email }
      accounts.push(account)
      links.set(account.id, sign.email)
      json(200, signedIn(account, false))
    },
    '/account/sign-in-methods'(body, json, res) {
      const account = ownerOf(body.refresh_token)
      const sign = pendings.get(body.pending)
      if (!sign) return refuse(json, 400, 'invalid_sign_in')
      if (!account) return refuse(json, 401, 'session_ended')
      link(json, account, sign.email, () => {
        pendings.delete(body.pending)
        res.writeHead(204).end()
      })
    },
    '/account/sign-in-methods/google/removal'(body, json, res) {
      const account = ownerOf(body.refresh_token)
      if (!account) return refuse(json, 401, 'session_ended')
      if (!logins.has(account.email)) return refuse(json, 409, 'last_sign_in_method')
      links.delete(account.id)
      closeOthers(account, body.refresh_token)
      res.writeHead(204).end()
    },
  }

  return {
    /** Whether it was a request of the sign-in through Google. */
    handle(path, body, json, res) {
      const route = routes[path]
      if (!route) return false
      // The connection ends, as without a network.
      if (isOffline) res.destroy()
      else route(body, json, res)
      return true
    },
    methodsOf: (account) => ({
      email: account.email,
      methods: [
        ...(logins.has(account.email) ? [{ kind: 'password' }] : []),
        ...(links.has(account.id) ? [{ kind: 'google', email: links.get(account.id) }] : []),
      ],
    }),
    /** Without `SSO_GOOGLE_*` it answers 503, as production may. */
    setUp(isOn) {
      isSetUp = isOn
    },
    goOffline(offline) {
      isOffline = offline
    },
    /** The account of `email` can already be entered by the Google with `google`. */
    hasGoogle(email, google) {
      links.set(accounts.find((account) => account.email === email).id, google)
    },
    /** The person has chosen the Google with `email`, or refused with `refusal`. */
    googleReturns(email, { vouches = true, refusal = null } = {}) {
      const code = randomUUID()
      codes.set(code, { ...started, email, vouches, refusal })
      return `${returnAddress}?code=${code}`
    },
  }
}
