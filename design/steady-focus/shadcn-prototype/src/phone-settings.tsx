import { useEffect, useId, useState, type FormEvent } from "react";
import { ChevronRight, CircleUserRound, CloudUpload, LogIn, LogOut, Paintbrush, Timer, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { accountCode, Alert, Field, hasGuestData, ImportList, plural, Resend, useImport, type GuestData } from "./account-dialog";
import { PomodoroSettingsDialog } from "./pomodoro-settings";
import { readPreviewStorage } from "./storage";
import {
  ExistingText, googleTitle, linkedNotice, noAccountTitle, NoAccountText, PasswordForm, passwordTitle, Providers, SignInMethods, UnverifiedText, useGoogle, useMethods, WaitingText,
} from "./sign-in-methods";
import { applyTheme, initialOf, profileNote, themeOptions, type SettingsProps } from "./settings-dialog";
import "./phone-settings.css";

// «Настройки» of the phone (#239, M15 (#136)) with the account pages of the mobile client: the account
// with the results that wait to be sent (#230), the sign-in with the password reset (#234), the guest
// import offer (#235, #236), and Google with the registration by email (#402).
export const settingsTitles = {
  main: "Настройки",
  profile: "Профиль",
  appearance: "Внешний вид",
  account: "Аккаунт Steady",
  signIn: "Вход в Steady",
  reset: "Восстановление пароля",
  resetCode: "Восстановление пароля",
  import: "Гостевые данные",
  signUp: "Регистрация",
  confirm: "Подтвердите email",
  google: googleTitle,
  noAccount: googleTitle,
  existing: "Вход в Steady",
  unverified: "Подтвердите email",
  setPassword: passwordTitle(false),
  changePassword: passwordTitle(true),
};
export type SettingsPage = keyof typeof settingsTitles;
// The page that «←» opens from a page.
export const settingsParents: Partial<Record<SettingsPage, SettingsPage>> = {
  reset: "signIn", resetCode: "reset", signUp: "signIn", confirm: "signUp", google: "signIn", noAccount: "signIn", existing: "noAccount", unverified: "signIn",
  setPassword: "account", changePassword: "account",
};

export function PhoneSettings({ page, onPageChange, account, setAccount, profileName, setProfileName, theme, setTheme, plan, setPlan, cycles, resetCycle, guest, onImport, notify, pending, assistant }:
  Omit<SettingsProps, "methods" | "setMethods" | "onPassword" | "signIn" | "signOut" | "onClose" | "account"> & {
    page: SettingsPage;
    onPageChange: (page: SettingsPage) => void;
    account: string | null;
    setAccount: (email: string | null) => void;
    guest: GuestData;
    onImport: () => void;
    notify: (text: string) => void;
    pending: number;
  }) {
  const [pomodoro, setPomodoro] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const profileField = useId();
  const themeGroup = useId();
  const initial = initialOf(profileName);
  const move = useImport(onImport, () => onPageChange("main"));
  const [methods, setMethods] = useMethods();
  const [googleEmail, setGoogleEmail] = useState("");
  const [linked, setLinked] = useState(false);
  const google = useGoogle("Не удалось войти через Google. Повторите попытку.", result => {
    setGoogleEmail(result.email);
    if (result.answer === "existing") signedIn(result.email, result.email, true);
    else if (result.answer === "unverified") sendCode("unverified");
    else go("noAccount");
  });
  // `account-session-closed` in the preview storage shows the account whose session ended (#230).
  const closed = !!account && readPreviewStorage("account-session-closed", false);

  useEffect(() => {
    if (theme !== "system") return applyTheme(theme);
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => applyTheme("system");
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [theme]);

  useEffect(() => setError(null), [page]);
  // The browser covers this page on a phone; «←» gives the sign-in up like «Отмена».
  useEffect(() => { if (google.waiting) go("google"); else if (page === "google") go("signIn"); }, [google.waiting]);
  useEffect(() => { if (page !== "google") google.cancel(); if (page === "signUp" || page === "main") google.forget(); }, [page]);

  function go(next: SettingsPage) {
    setCode("");
    onPageChange(next);
  }

  function signIn(event: FormEvent) {
    event.preventDefault();
    signedIn(email, page === "existing" ? googleEmail : null, true);
  }

  function signedIn(email: string, google: string | null, password: boolean) {
    const justLinked = !!google && password;
    setAccount(email);
    setMethods({ google, password });
    setLinked(justLinked);
    // Q20 (#136) (а): the offer comes after every sign-in while the guest has data.
    if (hasGuestData(guest)) return go("import");
    go("main");
    if (justLinked) notify(linkedNotice(email));
  }

  function sendCode(next: "resetCode" | "confirm" | "unverified") {
    if (readPreviewStorage("account-mail-fails", false)) return setError("Не удалось отправить письмо с кодом. Повторите попытку.");
    setResendAt(Date.now() + 60_000);
    go(next);
  }

  if (page === "profile") {
    return (
      <section className="phone-settings">
        <form className="phone-settings-card phone-profile-form" onSubmit={event => {
          event.preventDefault();
          const name = new FormData(event.currentTarget).get("name");
          setProfileName(typeof name === "string" ? name.trim() : "");
          onPageChange("main");
        }}>
          <div className="phone-settings-avatar" aria-hidden="true">{initial ?? <UserRound />}</div>
          <label htmlFor={profileField}>Имя профиля</label>
          <Input id={profileField} name="name" autoComplete="nickname" maxLength={48} defaultValue={profileName} placeholder="Гость" />
          <p>{profileNote(account)}</p>
          <Button type="submit">Сохранить</Button>
        </form>
      </section>
    );
  }

  if (page === "appearance") {
    return (
      <section className="phone-settings">
        <fieldset className="phone-settings-card phone-theme-options">
          <legend>Тема</legend>
          {themeOptions.map(([id, label, Icon]) => (
            <label className="phone-settings-row" key={id}>
              <Icon aria-hidden="true" /><span>{label}</span>
              <input type="radio" name={themeGroup} value={id} checked={theme === id} onChange={() => setTheme(id)} />
            </label>
          ))}
        </fieldset>
        <p className="phone-settings-note">Тема хранится на этом телефоне.</p>
      </section>
    );
  }

  if (page === "account" && account) {
    return (
      <section className="phone-settings">
        <div className="phone-settings-card phone-account-card">
          <span className="phone-settings-avatar" aria-hidden="true"><CircleUserRound /></span>
          <strong>{account}</strong>
          {closed && <p>Сессия завершилась. Войдите снова, чтобы отправить результаты и изменения задач.</p>}
        </div>
        {pending > 0 && (
          <div className="phone-settings-card phone-pending" role="status">
            <CloudUpload aria-hidden="true" />
            <span>{pending} {plural(pending, "результат ожидает", "результата ожидают", "результатов ожидают")} отправки</span>
            {closed ? <Button variant="ghost" size="sm" onClick={() => go("signIn")}>Войти</Button> : <Button variant="ghost" size="sm">Повторить</Button>}
          </div>
        )}
        {!closed && <>
          <h2 className="phone-settings-heading">Способы входа</h2>
          <SignInMethods methods={methods} setMethods={setMethods} onPassword={() => go(methods.password ? "changePassword" : "setPassword")} />
        </>}
        <Button variant="outline" className="phone-wide-action" onClick={() => { setAccount(null); go("main"); }}><LogOut /> Выйти</Button>
      </section>
    );
  }

  if ((page === "setPassword" || page === "changePassword") && account) {
    return (
      <section className="phone-settings phone-account-form">
        <PasswordForm account={account} has={methods.password} lead={text => <p className="phone-settings-lead">{text}</p>} submitClass="phone-wide-action"
          onDone={() => { setMethods({ ...methods, password: true }); go("account"); }} />
      </section>
    );
  }

  if (page === "google") {
    return (
      <section className="phone-settings phone-account-form">
        <p className="phone-settings-lead"><WaitingText /></p>
        <Button variant="outline" className="phone-wide-action" onClick={google.cancel}>Отмена</Button>
      </section>
    );
  }

  if (page === "noAccount") {
    return (
      <section className="phone-settings phone-account-form">
        <h2 className="phone-settings-question">{noAccountTitle}</h2>
        <p className="phone-settings-lead"><NoAccountText google={googleEmail} /></p>
        <div className="grid gap-2">
          <Button className="phone-wide-action" onClick={() => signedIn(googleEmail, googleEmail, false)}>Создать аккаунт</Button>
          <Button variant="outline" className="phone-wide-action" onClick={() => go("existing")}>Войти в существующий</Button>
        </div>
      </section>
    );
  }

  if (page === "signUp") {
    return (
      <section className="phone-settings phone-account-form">
        <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (password.length >= 8) sendCode("confirm"); }}>
          <Providers google={google} />
          <p className="phone-settings-lead">Мы отправим на email код подтверждения.</p>
          <Field id="phone-new-email" label="Email">
            <Input id="phone-new-email" type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />
          </Field>
          <Field id="phone-new-password" label="Пароль" hint="Не короче 8 символов">
            <Input id="phone-new-password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={event => setPassword(event.target.value)} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <div className="grid gap-2">
            <Button type="submit" className="phone-wide-action">{error ? "Повторить" : "Создать аккаунт"}</Button>
            <Button type="button" variant="ghost" className="phone-wide-action" onClick={() => go("signIn")}>У меня есть аккаунт</Button>
          </div>
        </form>
      </section>
    );
  }

  if (page === "confirm" || page === "unverified") {
    return (
      <section className="phone-settings phone-account-form">
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          if (code !== accountCode) return setError("Неверный или истёкший код");
          if (page === "unverified") go("noAccount");
          else signIn(event);
        }}>
          <p className="phone-settings-lead">{page === "unverified" ? <UnverifiedText google={googleEmail} /> : <>Код из 6 цифр отправлен на <strong>{email}</strong>.</>}</p>
          {page === "confirm" && <Button type="button" variant="link" className="phone-link" onClick={() => go("signUp")}>Изменить email</Button>}
          <Field id="phone-confirm-code" label="Код">
            <Input id="phone-confirm-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="account-code" aria-invalid={!!error || undefined}
              value={code} onChange={event => { setCode(event.target.value.replace(/\D/g, "")); setError(null); }} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <Resend until={resendAt} send={() => sendCode(page)} />
          <Button type="submit" className="phone-wide-action" disabled={code.length !== 6}>Подтвердить</Button>
        </form>
      </section>
    );
  }

  if (page === "signIn" || page === "existing") {
    return (
      <section className="phone-settings phone-account-form">
        <form className="grid gap-4" onSubmit={signIn}>
          {page === "existing" ? <p className="phone-settings-lead"><ExistingText google={googleEmail} /></p> : <Providers google={google} />}
          <Field id="phone-account-email" label="Email">
            <Input id="phone-account-email" type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />
          </Field>
          <Field id="phone-account-password" label="Пароль">
            <Input id="phone-account-password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
          </Field>
          <Button type="button" variant="link" className="phone-link" onClick={() => go("reset")}>Забыли пароль?</Button>
          <div className="grid gap-2">
            <Button type="submit" className="phone-wide-action">Войти</Button>
            {page === "signIn" && <Button type="button" variant="ghost" className="phone-wide-action" onClick={() => go("signUp")}>Создать аккаунт</Button>}
          </div>
        </form>
      </section>
    );
  }

  if (page === "reset") {
    return (
      <section className="phone-settings phone-account-form">
        <form className="grid gap-4" onSubmit={event => { event.preventDefault(); sendCode("resetCode"); }}>
          <p className="phone-settings-lead">Мы отправим код для нового пароля, если такой аккаунт есть.</p>
          <Field id="phone-reset-email" label="Email">
            <Input id="phone-reset-email" type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <Button type="submit" className="phone-wide-action">{error ? "Повторить" : "Получить код"}</Button>
        </form>
      </section>
    );
  }

  if (page === "resetCode") {
    return (
      <section className="phone-settings phone-account-form">
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          if (code !== accountCode) return setError("Неверный или истёкший код");
          if (password.length >= 8) signIn(event);
        }}>
          <p className="phone-settings-lead">Код из 6 цифр отправлен на <strong>{email}</strong>.</p>
          <Field id="phone-reset-code" label="Код">
            <Input id="phone-reset-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="account-code" aria-invalid={!!error || undefined}
              value={code} onChange={event => { setCode(event.target.value.replace(/\D/g, "")); setError(null); }} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <Field id="phone-reset-password" label="Новый пароль" hint="Не короче 8 символов">
            <Input id="phone-reset-password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={event => setPassword(event.target.value)} />
          </Field>
          <Resend until={resendAt} send={() => sendCode("resetCode")} />
          <Button type="submit" className="phone-wide-action" disabled={code.length !== 6}>Сменить пароль</Button>
        </form>
      </section>
    );
  }

  if (page === "import") {
    return (
      <section className="phone-settings phone-account-form">
        <h2 className="phone-settings-question">Перенести гостевые данные в аккаунт?</h2>
        <p className="phone-settings-lead">Вы вошли как <strong>{account}</strong>. Гостевые данные перейдут в аккаунт и пропадут из гостевого режима.</p>
        <div className="phone-settings-card"><ImportList guest={guest} /></div>
        {move.error && <Alert>{move.error}</Alert>}
        <div className="grid gap-2">
          <Button className="phone-wide-action" disabled={move.importing} onClick={move.start}>{move.label}</Button>
          <Button variant="ghost" className="phone-wide-action" disabled={move.importing} onClick={() => { go("main"); if (linked && account) notify(linkedNotice(account)); }}>Оставить в гостевом режиме</Button>
        </div>
      </section>
    );
  }

  return (
    <section className="phone-settings">
      <Button variant="ghost" className="phone-settings-profile" aria-label={`Профиль: ${profileName || "Гость"}`} onClick={() => go("profile")}>
        <span className="phone-settings-avatar" aria-hidden="true">{initial ?? <UserRound />}</span>
        <span><strong>{profileName || "Гость"}</strong><small>Профиль Steady</small></span>
        <ChevronRight aria-hidden="true" />
      </Button>
      <div className="phone-settings-card">
        <Button variant="ghost" className="phone-settings-row" onClick={() => go("appearance")}>
          <Paintbrush aria-hidden="true" /><span>Внешний вид</span>
          <small>{themeOptions.find(([id]) => id === theme)?.[1]}</small><ChevronRight aria-hidden="true" />
        </Button>
        <Button variant="ghost" className="phone-settings-row" onClick={() => setPomodoro(true)}>
          <Timer aria-hidden="true" /><span>Параметры помодоро</span>
          <small>{plan.settings.count} × {plan.settings.work} мин</small><ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <h2 className="phone-settings-heading">Аккаунт</h2>
      <div className="phone-settings-card">
        {account ? <>
          <Button variant="ghost" className="phone-settings-row" onClick={() => go("account")}>
            <CircleUserRound aria-hidden="true" /><span>{account}</span>
            {pending > 0 && <small>{pending} {plural(pending, "ожидает", "ожидают", "ожидают")} отправки</small>}<ChevronRight aria-hidden="true" />
          </Button>
          <Button variant="ghost" className="phone-settings-row" onClick={() => setAccount(null)}>
            <LogOut aria-hidden="true" /><span>Выйти</span>
          </Button>
        </> : (
          <Button variant="ghost" className="phone-settings-row" onClick={() => go("signIn")}>
            <LogIn aria-hidden="true" /><span>Войти</span><small>Гость</small><ChevronRight aria-hidden="true" />
          </Button>
        )}
      </div>
      {assistant && <>
        <h2 className="phone-settings-heading">Ассистент</h2>
        <div className="phone-settings-card phone-assistant">{assistant(() => {})}</div>
      </>}
      {pomodoro && (
        <PomodoroSettingsDialog initialPlan={plan} cycle={{ cycles, reset: resetCycle }}
          onClose={() => setPomodoro(false)} onSave={value => { setPlan(value); setPomodoro(false); }} />
      )}
    </section>
  );
}
