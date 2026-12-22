import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CircleUserRound, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { readPreviewStorage } from "./storage";

// The account dialog of the window (#125) with the steps of #189, #190 and the guest import offer of
// #192, #193. The prototype has no sso: any password signs in, the code is 246810, and
// `account-mail-fails` in the preview storage makes sending a code fail.
type Step = "signIn" | "signUp" | "confirm" | "reset" | "resetCode" | "import" | "account";
const code = "246810";
const titles: Record<Step, string> = {
  signIn: "Вход в Steady", signUp: "Регистрация", confirm: "Подтвердите email", reset: "Восстановление пароля",
  resetCode: "Восстановление пароля", import: "Перенести гостевые данные в аккаунт?", account: "Аккаунт Steady",
};

export type GuestData = { tasks: number; results: number; settings: boolean };

const plural = (count: number, one: string, few: string, many: string) =>
  count % 10 === 1 && count % 100 !== 11 ? one : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? few : many;

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const Alert = ({ children }: { children: ReactNode }) => <p role="alert" className="text-sm text-destructive">{children}</p>;

function useCountdown(until: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (until <= now) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until, now]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

function Resend({ until, send }: { until: number; send: () => void }) {
  const left = useCountdown(until);
  return (
    <Button type="button" variant="link" size="sm" className="h-auto justify-start px-0" disabled={left > 0} onClick={send}>
      {left > 0 ? `Отправить код ещё раз через 0:${String(left).padStart(2, "0")}` : "Отправить код ещё раз"}
    </Button>
  );
}

export function AccountDialog({ guest, onSignedIn, onImport }: { guest: GuestData; onSignedIn: (email: string) => void; onImport: () => void }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [entered, setEntered] = useState("");
  const [account, setAccount] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const [importing, setImporting] = useState(false);

  function go(next: Step) {
    setStep(next);
    setError(null);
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
    setAccount(email);
    onSignedIn(email);
    // Q20 (#136) (а): the offer comes after every sign-in while the guest has data.
    if (guest.tasks || guest.results || guest.settings) go("import");
    else setOpen(false);
  }

  function checkCode(event: FormEvent, after: () => void) {
    event.preventDefault();
    if (attempts >= 4) return setError("Слишком много попыток — запросите новый код");
    if (entered !== code) {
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
    <Dialog open={open} onOpenChange={next => { setOpen(next); if (next) go(account ? "account" : "signIn"); }}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">{account ? <CircleUserRound /> : <LogIn />}{account ? "Аккаунт" : "Войти"}</Button>
      </DialogTrigger>
      {/* The import offer needs room for its two actions in one row. */}
      <DialogContent className={step === "import" ? "w-[min(30rem,calc(100vw-2rem))] gap-4 sm:max-w-[30rem]" : "w-[min(24rem,calc(100vw-2rem))] gap-4"}>
        <DialogTitle>{titles[step]}</DialogTitle>
        {step === "signIn" && (
          <form className="grid gap-4" onSubmit={event => { event.preventDefault(); signedIn(); }}>
            <DialogDescription className="sr-only">Email и пароль аккаунта Steady</DialogDescription>
            {emailField}
            <Field id="account-password" label="Пароль">
              <Input id="account-password" type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} />
            </Field>
            <Button type="button" variant="link" size="sm" className="-mt-2 h-auto justify-self-start px-0" onClick={() => go("reset")}>Забыли пароль?</Button>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="ghost" onClick={() => go("signUp")}>Создать аккаунт</Button>
              <Button type="submit">Войти</Button>
            </div>
          </form>
        )}
        {step === "signUp" && (
          <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (password.length >= 8) sendCode("confirm"); }}>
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
        {(step === "confirm" || step === "resetCode") && (
          <form className="grid gap-4" onSubmit={event => checkCode(event, step === "confirm" ? signedIn : () => password.length >= 8 && signedIn())}>
            <DialogDescription>
              Код из 6 цифр отправлен на <strong className="text-foreground">{email}</strong>.
              {step === "confirm" && <> <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => go("signUp")}>Изменить email</Button></>}
            </DialogDescription>
            <Field id="account-code" label="Код">
              <Input id="account-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="account-code" aria-invalid={!!error || undefined}
                value={entered} onChange={event => { setEntered(event.target.value.replace(/\D/g, "")); setError(null); }} />
            </Field>
            {error && <Alert>{error}</Alert>}
            {step === "resetCode" && (
              <Field id="account-reset-password" label="Новый пароль" hint="Не короче 8 символов">
                <Input id="account-reset-password" type="password" autoComplete="new-password" required minLength={8} maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} />
              </Field>
            )}
            <Resend until={resendAt} send={() => sendCode(step)} />
            {submitRow(<Button type="submit" disabled={entered.length !== 6}>{step === "confirm" ? "Подтвердить" : "Сменить пароль"}</Button>)}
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
              Вы вошли как <strong className="text-foreground">{account}</strong>. Гостевые данные перейдут в аккаунт и пропадут из гостевого режима.
            </DialogDescription>
            <ul className="import-list">
              {guest.tasks > 0 && <li><span>Задачи</span><strong>{guest.tasks} {plural(guest.tasks, "задача", "задачи", "задач")}</strong></li>}
              {guest.results > 0 && <li><span>Результаты</span><strong>{guest.results} {plural(guest.results, "результат", "результата", "результатов")}</strong></li>}
              {guest.settings && <li><span>Настройки помодоро</span><strong>Перенести</strong></li>}
            </ul>
            {error && <Alert>{error}</Alert>}
            {submitRow(<>
              <Button variant="outline" disabled={importing} onClick={() => setOpen(false)}>Оставить в гостевом режиме</Button>
              <Button disabled={importing} onClick={() => {
                setImporting(true);
                setError(null);
                // `account-import-fails` in the preview storage shows the error of #192; nothing moves then.
                setTimeout(() => {
                  setImporting(false);
                  if (readPreviewStorage("account-import-fails", false)) return setError("Не удалось перенести данные. Повторите попытку.");
                  onImport();
                  setOpen(false);
                }, 1200);
              }}>
                {importing ? "Переносим…" : error ? "Повторить" : "Перенести"}
              </Button>
            </>)}
          </>
        )}
        {step === "account" && (
          <>
            <p className="flex items-center gap-2 text-sm"><CircleUserRound className="size-4 text-muted-foreground" aria-hidden />{account}</p>
            {submitRow(<><Button variant="outline" onClick={() => { setAccount(null); setOpen(false); }}>Выйти</Button><Button onClick={() => setOpen(false)}>Готово</Button></>)}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
