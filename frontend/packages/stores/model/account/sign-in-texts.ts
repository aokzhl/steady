import type { ProviderProblem } from '@steady/native-session/provider'

/** What to tell of a step through Google that came to nothing; null when there is nothing to tell. */
export type ProblemTexts = Record<ProviderProblem, string | null>

const offline = 'Нет сети. Проверьте соединение и повторите попытку.'
const noBrowser = 'Не удалось открыть браузер. Повторите попытку.'
const sessionEnded = 'Сессия завершилась. Войдите снова.'
const mail = {
  wrong_code: 'Неверный или истёкший код',
  too_many_codes: 'Слишком много запросов. Повторите позже.',
  too_many_attempts: 'Слишком много попыток — запросите новый код',
  mail_unavailable: 'Не удалось отправить письмо с кодом. Повторите попытку.',
}
/** Under the list, and for an unlink that came too late. */
export const lastMethodNote =
  'Google – единственный способ входа. Чтобы отвязать его, сначала задайте пароль.'
const signInFailed = 'Не удалось войти через Google. Повторите попытку.'
const linkFailed = 'Не удалось привязать Google. Повторите попытку.'

export const signInProblems: ProblemTexts = {
  ...mail,
  offline,
  no_browser: noBrowser,
  account_unconfirmed: 'Не удалось открыть аккаунт. Проверьте соединение и начните вход снова.',
  cancelled: null,
  provider_failed: signInFailed,
  provider_unavailable: signInFailed,
  failed: signInFailed,
  email_unusable:
    'Google не передал email, без него аккаунт не создать. Выберите другой Google или войдите по email.',
  invalid_sign_in: 'Вход через Google прервался. Начните его снова.',
  account_has_other_link: 'К аккаунту привязан другой Google. Войдите через него или по паролю.',
  linked_to_other_account: 'Этот Google уже привязан к другому аккаунту.',
  // A sign-in meets neither.
  last_sign_in_method: lastMethodNote,
  session_ended: sessionEnded,
}

export const linkProblems: ProblemTexts = {
  ...signInProblems,
  provider_failed: linkFailed,
  provider_unavailable: linkFailed,
  failed: linkFailed,
  email_unusable: linkFailed,
  invalid_sign_in: 'Привязка Google прервалась. Начните её снова.',
  account_has_other_link: 'К аккаунту уже привязан другой Google. Сначала отвяжите его.',
  linked_to_other_account:
    'Этот Google уже привязан к другому аккаунту. Выберите другой Google или отвяжите этот в том аккаунте.',
}

const unlinkFailed = 'Не удалось отвязать Google. Повторите попытку.'
export const unlinkProblems: ProblemTexts = {
  ...linkProblems,
  provider_failed: unlinkFailed,
  provider_unavailable: unlinkFailed,
  failed: unlinkFailed,
  invalid_sign_in: unlinkFailed,
}

const passwordFailed = 'Не удалось проверить код. Повторите попытку.'
export const passwordProblems: ProblemTexts = {
  ...linkProblems,
  provider_failed: passwordFailed,
  provider_unavailable: passwordFailed,
  failed: passwordFailed,
  invalid_sign_in: passwordFailed,
}

const notRead = 'Не удалось прочитать способы входа. Повторите попытку.'
export const readProblems: ProblemTexts = { ...linkProblems, failed: notRead }

/** After a sign-in that has linked Google to an account there was. */
export const linkedNotice = (account: string) =>
  `Вы вошли как ${account}. Google привязан к аккаунту`

/** After «Войти в существующий»: the person is in the account whatever became of the Google they had chosen. */
export function notLinkedNotice(reason: ProviderProblem) {
  if (reason === 'account_has_other_link') return 'К аккаунту уже привязан другой Google'
  if (reason === 'linked_to_other_account') return 'Этот Google уже привязан к другому аккаунту'
  return 'Вы вошли, но Google не привязан. Привяжите его в настройках'
}
