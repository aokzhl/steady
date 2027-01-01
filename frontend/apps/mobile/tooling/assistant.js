// Tells the scripted Assistant of a flow tagged `assistant` what to do: DO is a function of
// frontend/tooling/assistant-fixture.mjs, or what it has under that name, and WITH its arguments as JSON. A flow
// tagged `sso` tells the stub in the same way, see `ofAccounts` in smoke/sso-stub.mjs.
// The answer goes to `output.assistant`.
const answer = http.post(`${ASSISTANT}/${DO}`, { body: typeof WITH === 'undefined' ? '[]' : WITH })
if (answer.status !== 200) throw new Error(answer.body)
output.assistant = json(answer.body)
