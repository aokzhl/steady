import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CircleUserRound, LogIn, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { DeletedLead, DeletionFacts, DeletionLead, PolicyLink, useDeletion } from "./account-deletion";
import type { Focus } from "./focus-state";
import { readPreviewStorage } from "./storage";
import { SettingsDialog, type SettingsProps } from "./settings-dialog";

// The account dialog of the window (#125) with the steps of #189, #190 and the guest import offer of
// #192, #193. The prototype has no sso: any password signs in, the code is 246810, and
// `account-mail-fails` in the preview storage makes sending a code fail. Signed in, it shows the account as the
// app does, with its deletion (#390).
type Step = "account" | "delete" | "deleted" | "signIn" | "signUp" | "confirm" | "reset" | "resetCode" | "import";
export const accountCode = "246810";
const titles: Record<Step, string> = {
  account: "Аккаунт Steady", delete: "Удалить аккаунт?", deleted: "Аккаунт удалён",
  signIn: "Вход в Steady", signUp: "Регистрация", confirm: "Подтвердите email", reset: "Восстановление пароля",
  resetCode: "Восстановление пароля", import: "Перенести гостевые данные в аккаунт?",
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

function AccountDialog({ open, first, onOpenChange, account, session, guest, onSignedIn, onImport, onSignOut, onDelete, openSettings }: {
  open: boolean; /** The step it opens with. */ first: Step; onOpenChange: (open: boolean) => void; account: string | null; session: Focus["session"];
  guest: GuestData; onSignedIn: (email: string) => void; onImport: () => void; onSignOut: () => void; onDelete: () => void; openSettings: () => void;
}) {
  const [step, setStep] = useState<Step>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [entered, setEntered] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const move = useImport(onImport, () => onOpenChange(false));

  const deletion = useDeletion(() => { onDelete(); go("deleted"); });

  useEffect(() => {
    if (!open) return;
    if (account) setEmail(account);
    if (first === "delete") deletion.open();
    go(first);
  }, [open]);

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

  function askDelete() {
    deletion.open();
    go("delete");
  }

  function signedIn() {
    // The new password was asked for the deletion, which goes on with it.
    if (account) {
      deletion.reset(password);
      return go("delete");
    }
    onSignedIn(email);
    // Q20 (#136) (а): the offer comes after every sign-in while the guest has data.
    if (hasGuestData(guest)) go("import");
    else onOpenChange(false);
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
    <Dialog open={open} onOpenChange={next => { if (!deletion.deleting) onOpenChange(next); }}>
      {/* The import offer needs room for its two actions in one row. */}
      {/* The app closes these with their own buttons. */}
      <DialogContent showCloseButton={!["account", "delete", "deleted"].includes(step)} className={step === "import" ? "w-[min(30rem,calc(100vw-2rem))] gap-4 sm:max-w-[30rem]" : "w-[min(24rem,calc(100vw-2rem))] gap-4"}>
        <DialogTitle>{titles[step]}</DialogTitle>
        {step === "account" && (
          <>
            <DialogDescription className="sr-only">Аккаунт на этом Mac</DialogDescription>
            <p className="flex items-center gap-2 text-sm"><CircleUserRound className="size-4 text-muted-foreground" aria-hidden />{account}</p>
            <Button type="button" variant="link" size="sm" className="h-auto justify-self-start px-0" onClick={askDelete}>Удалить аккаунт…</Button>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className="mr-auto" onClick={openSettings}>Настройки…</Button>
              <Button variant="outline" onClick={() => { onOpenChange(false); onSignOut(); }}>Выйти</Button>
              <Button onClick={() => onOpenChange(false)}>Готово</Button>
            </div>
          </>
        )}
        {step === "delete" && account && (
          <form className="grid gap-4" onSubmit={deletion.start}>
            <DialogDescription><DeletionLead email={account} /></DialogDescription>
            <DeletionFacts session={session} />
            <Field id="account-delete-password" label="Пароль">
              <Input id="account-delete-password" type="password" autoComplete="current-password" autoFocus maxLength={1024} disabled={deletion.deleting || deletion.blocked}
                aria-invalid={deletion.problem === "password" || undefined} value={deletion.password} onChange={event => deletion.type(event.target.value)} />
            </Field>
            {deletion.text && <Alert>{deletion.text}</Alert>}
            <Button type="button" variant="link" size="sm" className="-mt-2 h-auto justify-self-start px-0" disabled={deletion.deleting} onClick={() => go("reset")}>Забыли пароль?</Button>
            {submitRow(<>
              <Button type="button" variant="ghost" disabled={deletion.deleting} onClick={() => onOpenChange(false)}>Отмена</Button>
              <Button type="submit" variant="destructive" disabled={!deletion.password || deletion.deleting || deletion.blocked}>
                {deletion.deleting ? "Удаляем…" : deletion.problem === "silent" ? "Повторить" : "Удалить аккаунт"}</Button>
            </>)}
          </form>
        )}
        {step === "deleted" && (
          <>
            <DialogDescription><DeletedLead email={email} /></DialogDescription>
            {submitRow(<Button onClick={() => onOpenChange(false)}>Готово</Button>)}
          </>
        )}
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
            <p className="text-xs text-muted-foreground">Какие данные хранит Steady и зачем, сказано в <PolicyLink>политике конфиденциальности</PolicyLink>.</p>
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
              <Button type="button" variant="ghost" onClick={() => go(account ? "delete" : "signIn")}>{account ? "Назад" : "Назад ко входу"}</Button>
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
              <Button variant="outline" disabled={move.importing} onClick={() => onOpenChange(false)}>Оставить в гостевом режиме</Button>
              <Button disabled={move.importing} onClick={move.start}>{move.label}</Button>
            </>)}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// The account in the window header (#125, #238): a guest has a menu with «Войти…» and «Настройки…», an account
// opens the dialog, as in the app.
export function AccountMenu({ account, setAccount, guest, onImport, onDelete, session, settings }: {
  account: string | null; setAccount: (email: string | null) => void; guest: GuestData; onImport: () => void;
  onDelete: () => void; session: Focus["session"];
  settings: Omit<SettingsProps, "account" | "signIn" | "signOut" | "deleteAccount" | "onClose">;
}) {
  const [dialog, setDialog] = useState<"account" | "delete" | "settings" | null>(null);
  return (
    <>
      {account ? <Button variant="ghost" size="sm" onClick={() => setDialog("account")}><CircleUserRound />Аккаунт</Button> : <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm"><LogIn />Войти</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem onSelect={() => setDialog("account")}><LogIn /> Войти…</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDialog("settings")}><Settings /> Настройки…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
      <AccountDialog open={dialog === "account" || dialog === "delete"} first={!account ? "signIn" : dialog === "delete" ? "delete" : "account"}
        onOpenChange={open => { if (!open) setDialog(null); }} account={account} session={session} guest={guest}
        onSignedIn={setAccount} onImport={onImport} onSignOut={() => setAccount(null)} onDelete={onDelete} openSettings={() => setDialog("settings")} />
      {dialog === "settings" && (
        <SettingsDialog {...settings} account={account} onClose={() => setDialog(null)}
          signIn={() => setDialog("account")} signOut={() => setAccount(null)} deleteAccount={() => setDialog("delete")} />
      )}
    </>
  );
}
