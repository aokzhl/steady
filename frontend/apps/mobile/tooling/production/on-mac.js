// Has the Mac of `mise run assistant:phone` do its step DO and waits until it is done (../assistant-phone.mjs).
const answer = http.post(`${MAC}/${DO}`, { body: '' })
if (answer.status !== 200) throw new Error(answer.body)
