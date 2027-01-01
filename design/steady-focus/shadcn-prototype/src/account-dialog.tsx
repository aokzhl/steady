import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CircleUserRound, LogIn, LogOut, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { readPreviewStorage } from "./storage";
import { SettingsDialog, type SettingsProps } from "./settings-dialog";
import {
  ExistingText, googleTitle, linkedNotice, noAccountTitle, NoAccountText, PasswordForm, passwordTitle, Providers, UnverifiedText, useGoogle, useMethods, WaitingText,
} from "./sign-in-methods";

// The account dialog of the window (#125) with the steps of #189, #190 and the guest import offer of
// #192, #193. The prototype has no sso: any password signs in, the code is 246810, and
// `account-mail-fails` in the preview storage makes sending a code fail.
// The steps of Google (#398): the question about creating an account, the sign-in that links Google
// to an account there is, and the code for an email Google does not vouch for.
type Step = "signIn" | "signUp" | "confirm" | "reset" | "resetCode" | "import" | "noAccount" | "existing" | "unverified";
export const accountCode = "246810";
const titles: Record<Step, string> = {
  signIn: "Вход в Steady", signUp: "Регистрация", confirm: "Подтвердите email", reset: "Восстановление пароля",
  resetCode: "Восстановление пароля", import: "Перенести гостевые данные в аккаунт?",
  noAccount: noAccountTitle, existing: "Вход в Steady", unverified: "Подтвердите email",
};

export type GuestData = { tasks: number; results: number; settings: boolean };
export const hasGuestData = (guest: GuestData) => !!(guest.tasks || guest.results || guest.settings);

export const plural = (count: number, one: string, few: string, many: string) =>
  count % 10 === 1 && count % 100 !== 11 ? one : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? few : many;

export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export const Alert = ({ children }: { children: ReactNode }) => <p role="alert" className="text-sm text-destructive">{children}</p>;

function useCountdown(until: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (until <= now) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until, now]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export function Resend({ until, send }: { until: number; send: () => void }) {
  const left = useCountdown(until);
  return (
    <Button type="button" variant="link" size="sm" className="h-auto justify-start px-0" disabled={left > 0} onClick={send}>
      {left > 0 ? `Отправить код ещё раз через 0:${String(left).padStart(2, "0")}` : "Отправить код ещё раз"}
    </Button>
  );
}

// What the guest moves into the account (#192, #193).
export function ImportList({ guest }: { guest: GuestData }) {
  return (
    <ul className="import-list">
      {guest.tasks > 0 && <li><span>Задачи</span><strong>{guest.tasks} {plural(guest.tasks, "задача", "задачи", "задач")}</strong></li>}
      {guest.results > 0 && <li><span>Результаты</span><strong>{guest.results} {plural(guest.results, "результат", "результата", "результатов")}</strong></li>}
      {guest.settings && <li><span>Настройки помодоро</span><strong>Перенести</strong></li>}
    </ul>
  );
}

// The move of the guest data: `account-import-fails` in the preview storage shows the error of #192;
// nothing moves then.
export function useImport(onImport: () => void, done: () => void) {
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function start() {
    setImporting(true);
    setError(null);
    setTimeout(() => {
      setImporting(false);
      if (readPreviewStorage("account-import-fails", false)) return setError("Не удалось перенести данные. Повторите попытку.");
      onImport();
      done();
    }, 1200);
  }
  return { importing, error, start, label: importing ? "Переносим…" : error ? "Повторить" : "Перенести" };
}

function AccountDialog({ open, onOpenChange, guest, onSignedIn, onImport, onLinked }: {
  open: boolean; onOpenChange: (open: boolean) => void; guest: GuestData; onImport: () => void;
  // `google` is the one the account was just entered with or linked to.
  onSignedIn: (email: string, google: string | null, password: boolean) => void; onLinked: (email: string) => void;
}) {
  const [step, setStep] = useState<Step>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [entered, setEntered] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const [googleEmail, setGoogleEmail] = useState("");
  const [linked, setLinked] = useState(false);
  const move = useImport(onImport, close);
  const google = useGoogle("Не удалось войти через Google. Повторите попытку.", result => {
    setGoogleEmail(result.email);
    if (result.answer === "existing") googleSignedIn(result.email, true);
    else if (result.answer === "unverified") sendCode("unverified");
    else go("noAccount");
  });

  useEffect(() => { if (open) { setLinked(false); go("signIn"); } else google.cancel(); }, [open]);

  function close() {
    onOpenChange(false);
    if (linked) onLinked(email);
  }

  function go(next: Step) {
    setStep(next);
    setError(null);
    google.forget();
    setEntered("");
    setAttempts(0);
  }

  // Sending a code fails while the preview storage says so; otherwise the next one waits 60 s.
  function sendCode(next: Step) {
    if (readPreviewStorage("account-mail-fails", false)) {
      setError("Не удалось отправить письмо с кодом. Повторите попытку.");
      return;
    }
    setResendAt(Date.now() + 60_000);
    go(next);
  }

  function signedIn() {
    onSignedIn(email, step === "existing" ? googleEmail : null, true);
    setLinked(step === "existing");
    offerImport(email, step === "existing");
  }

  function googleSignedIn(email: string, password: boolean) {
    setEmail(email);
    onSignedIn(email, email, password);
    setLinked(password);
    offerImport(email, password);
  }

  function offerImport(email: string, linked: boolean) {
    // Q20 (#136) (а): the offer comes after every sign-in while the guest has data.
    if (hasGuestData(guest)) return go("import");
    onOpenChange(false);
    if (linked) onLinked(email);
  }

  function checkCode(event: FormEvent, after: () => void) {
    event.preventDefault();
    if (attempts >= 4) return setError("Слишком много попыток — запросите новый код");
    if (entered !== accountCode) {
      setAttempts(value => value + 1);
      return setError("Неверный или истёкший код");
    }
    after();
  }

  const submitRow = (children: ReactNode) => <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>;
  const emailField = (
    <Field id="account-email" label="Email">
      <Input id="account-email" type="email" autoComplete="username" required maxLength={320} value={email} onChange={event => setEmail(event.target.value)} />
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={next => next ? onOpenChange(true) : close()}>
      {/* The import offer and the question about creating an account need room for their two actions in one row. */}
      <DialogContent onOpenAutoFocus={event => { event.preventDefault(); document.getElementById("account-email")?.focus(); }}
        className={step === "import" || (step === "noAccount" && !google.waiting) ? "w-[min(30rem,calc(100vw-2rem))] gap-4 sm:max-w-[30rem]" : "w-[min(24rem,calc(100vw-2rem))] gap-4"}>
        <DialogTitle>{google.waiting ? googleTitle : titles[step]}</DialogTitle>
        {google.waiting ? <>
          <DialogDescription><WaitingText /></DialogDescription>
          {submitRow(<Button variant="outline" onClick={google.cancel}>Отмена</Button>)}
        </> : <>
        {step === "noAccount" && <>
          <DialogDescription><NoAccountText google={googleEmail} /></DialogDescription>
          {submitRow(<>
            <Button variant="outline" onClick={() => go("existing")}>Войти в существующий</Button>
            <Button onClick={() => googleSignedIn(googleEmail, false)}>Создать аккаунт</Button>
          </>)}
        </>}
        {(step === "signIn" || step === "existing") && (
          <form className="grid gap-4" onSubmit={event => { event.preventDefault(); signedIn(); }}>
            {step === "existing" ? <DialogDescription><ExistingText google={googleEmail} /></DialogDescription> : <>
              <DialogDescription className="sr-only">Google или email и пароль аккаунта Steady</DialogDescription>
              <Providers google={google} />
            </>}
            {emailField}
            <Field id="account-password" label="Пароль">
              <Input id="account-password" type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} />
            </Field>
            <Button type="button" variant="link" size="sm" className="-mt-2 h-auto justify-self-start px-0" onClick={() => go("reset")}>Забыли пароль?</Button>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {step === "existing" ? <Button type="button" variant="ghost" onClick={() => go("noAccount")}>Назад</Button> :
                <Button type="button" variant="ghost" onClick={() => go("signUp")}>Создать аккаунт</Button>}
              <Button type="submit">Войти</Button>
            </div>
          </form>
        )}
        {step === "signUp" && (
          <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (password.length >= 8) sendCode("confirm"); }}>
            <Providers google={google} />
            <DialogDescription>Мы отправим на email код подтверждения.</DialogDescription>
            {emailField}
            <Field id="account-new-password" label="Пароль" hint="Не короче 8 символов">
              <Input id="account-new-password" type="password" autoComplete="new-password" required minLength={8} maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} />
            </Field>
            {error && <Alert>{error}</Alert>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="ghost" onClick={() => go("signIn")}>У меня есть аккаунт</Button>
              <Button type="submit">{error ? "Повторить" : "Создать аккаунт"}</Button>
            </div>
          </form>
        )}
        {(step === "confirm" || step === "resetCode" || step === "unverified") && (
          <form className="grid gap-4" onSubmit={event => checkCode(event, step === "unverified" ? () => go("noAccount") :
            step === "confirm" ? signedIn : () => password.length >= 8 && signedIn())}>
            <DialogDescription>
              {step === "unverified" ? <UnverifiedText google={googleEmail} /> : <>Код из 6 цифр отправлен на <strong className="text-foreground">{email}</strong>.</>}
              {step === "confirm" && <> <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => go("signUp")}>Изменить email</Button></>}
            </DialogDescription>
            <Field id="account-code" label="Код">
              <Input id="account-code" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="account-code" aria-invalid={!!error || undefined}
                value={entered} onChange={event => { setEntered(event.target.value.replace(/\D/g, "")); setError(null); }} />
            </Field>
            {error && <Alert>{error}</Alert>}
            {step === "resetCode" && (
              <Field id="account-reset-password" label="Новый пароль" hint="Не короче 8 символов">
                <Input id="account-reset-password" type="password" autoComplete="new-password" required minLength={8} maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} />
              </Field>
            )}
            <Resend until={resendAt} send={() => sendCode(step)} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {step === "unverified" && <Button type="button" variant="ghost" className="mr-auto" onClick={() => go("signIn")}>Назад ко входу</Button>}
              <Button type="submit" disabled={entered.length !== 6}>{step === "resetCode" ? "Сменить пароль" : "Подтвердить"}</Button>
            </div>
          </form>
        )}
        {step === "reset" && (
          <form className="grid gap-4" onSubmit={event => { event.preventDefault(); sendCode("resetCode"); }}>
            <DialogDescription>Мы отправим код для нового пароля, если такой аккаунт есть.</DialogDescription>
            {emailField}
            {error && <Alert>{error}</Alert>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="ghost" onClick={() => go("signIn")}>Назад ко входу</Button>
              <Button type="submit">{error ? "Повторить" : "Получить код"}</Button>
            </div>
          </form>
        )}
        {step === "import" && (
          <>
            <DialogDescription>
              Вы вошли как <strong className="text-foreground">{email}</strong>. Гостевые данные перейдут в аккаунт и пропадут из гостевого режима.
            </DialogDescription>
            <ImportList guest={guest} />
            {move.error && <Alert>{move.error}</Alert>}
            {submitRow(<>
              <Button variant="outline" disabled={move.importing} onClick={close}>Оставить в гостевом режиме</Button>
              <Button disabled={move.importing} onClick={move.start}>{move.label}</Button>
            </>)}
          </>
        )}
        </>}
      </DialogContent>
    </Dialog>
  );
}

// The account menu of the window header (#125, #238): «Войти…» or the email with «Выйти», and
// «Настройки…» for both.
export function AccountMenu({ account, setAccount, guest, onImport, notify, settings }: {
  account: string | null; setAccount: (email: string | null) => void; guest: GuestData; onImport: () => void;
  notify: (text: string) => void;
  settings: Omit<SettingsProps, "account" | "methods" | "setMethods" | "onPassword" | "signIn" | "signOut" | "onClose">;
}) {
  const [dialog, setDialog] = useState<"account" | "settings" | "password" | null>(null);
  const [methods, setMethods] = useMethods();
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm">{account ? <CircleUserRound /> : <LogIn />}{account ? "Аккаунт" : "Войти"}</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {account ? <DropdownMenuLabel className="font-normal text-muted-foreground">{account}</DropdownMenuLabel> :
            <DropdownMenuItem onSelect={() => setDialog("account")}><LogIn /> Войти…</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDialog("settings")}><Settings /> Настройки…</DropdownMenuItem>
          {account && <DropdownMenuItem onSelect={() => setAccount(null)}><LogOut /> Выйти</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <AccountDialog open={dialog === "account"} onOpenChange={open => setDialog(open ? "account" : null)} guest={guest}
        onSignedIn={(email, google, password) => { setAccount(email); setMethods({ google, password }); }} onImport={onImport} onLinked={email => notify(linkedNotice(email))} />
      {dialog === "settings" && (
        <SettingsDialog {...settings} account={account} methods={methods} setMethods={setMethods} onPassword={() => setDialog("password")} onClose={() => setDialog(null)}
          signIn={() => setDialog("account")} signOut={() => setAccount(null)} />
      )}
      <Dialog open={dialog === "password"} onOpenChange={open => setDialog(open ? "password" : "settings")}>
        <DialogContent className="w-[min(24rem,calc(100vw-2rem))] gap-4">
          <DialogTitle>{passwordTitle(methods.password)}</DialogTitle>
          {account && <PasswordForm account={account} has={methods.password} lead={text => <DialogDescription>{text}</DialogDescription>} submitClass="justify-self-end"
            onDone={() => { setMethods({ ...methods, password: true }); setDialog("settings"); }} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
