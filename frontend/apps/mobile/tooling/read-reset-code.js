// Puts the code of the last letter to EMAIL into output.code; MAIL is Mailpit of the stand.
const query = encodeURIComponent(`to:"${EMAIL}"`)
const letters = json(http.get(`${MAIL}/api/v1/search?query=${query}`).body).messages
if (letters.length === 0) throw new Error('No letter to ' + EMAIL)
const { Text } = json(http.get(`${MAIL}/api/v1/message/${letters[0].ID}`).body)
output.code = /^\d{6}$/m.exec(Text.replace(/\r/g, ''))[0]
