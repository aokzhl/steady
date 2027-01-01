import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import googleMark from "./assets/google-g.svg";
import { accountCode, Alert, Field, Resend } from "./account-dialog";
import { isPhonePreview } from "./preview-platform";
import { readPreviewStorage, useStoredState } from "./storage";
import "./sign-in-methods.css";

// «Продолжить с Google» and «Способы входа» (#398, ADR-0017), shared by the Mac dialogs and the phone
// pages. The prototype opens no browser: `google-answer` in the preview storage is what comes back.
//   new         Google vouches for the email, no account yet: the question about creating one
//   existing    Google vouches for the email of an account: signed in at once
//   unverified  Google does not vouch: the code from the letter, then the question
//   taken       this Google already belongs to another account (from «Способы входа»)
//   waiting     the browser is still open; failed and offline are the two errors
type Answer = "new" | "existing" | "unverified" | "taken" | "waiting" | "failed" | "offline";
export type GoogleResult = { answer: "new" | "existing" | "unverified" | "taken"; email: string };
// What an account can be entered with: at least one of them stays (ADR-0017).
export type Methods = { google: string | null; password: boolean };
export const useMethods = () => useStoredState<Methods>("sign-in-methods", { google: null, password: true });

export const googleTitle = "Вход через Google";
export const noAccountTitle = "Аккаунта с этим Google ещё нет";
export const linkedNotice = (account: string) => `Вы вошли как ${account}. Google привязан к аккаунту`;
const offline = "Нет сети. Проверьте соединение и повторите попытку.";

// One trip to the browser and back.
export function useGoogle(failed: string, onResult: (result: GoogleResult) => void) {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    waiting, error,
    forget: () => setError(null),
    cancel: () => { clearTimeout(timer.current); setWaiting(false); },
    start: () => {
      const answer = readPreviewStorage<Answer>("google-answer", "new");
      setError(answer === "offline" ? offline : null);
      if (answer === "offline") return;
      setWaiting(true);
      if (answer === "waiting") return;
      timer.current = window.setTimeout(() => {
        setWaiting(false);
        if (answer === "failed") setError(failed);
        else onResult({ answer, email: answer === "unverified" ? "anna@example.com" : "anna.steady@gmail.com" });
      }, 1200);
    },
  };
}

// The ways in without a password stand over the form, one under another: Apple takes the next row.
// The button follows https://developers.google.com/identity/branding-guidelines.
export function Providers({ google }: { google: ReturnType<typeof useGoogle> }) {
  return (
    <>
      <div className="grid gap-2">
        <button type="button" className="google-button" onClick={google.start}>
          <img src={googleMark} alt="" width={20} height={20} />Продолжить с Google
        </button>
        {google.error && <Alert>{google.error}</Alert>}
      </div>
      <p className="provider-divider">или по email</p>
    </>
  );
}

export function WaitingText() {
  return <>
    Продолжите в браузере. После входа вы вернётесь в Steady.
    {/* The phone sees that its browser was closed, the Mac does not. */}
    {!isPhonePreview && " Если закрыли страницу, нажмите «Отмена» и начните снова."}
  </>;
}
const Strong = ({ children }: { children: ReactNode }) => <strong className="font-semibold text-foreground">{children}</strong>;
export const NoAccountText = ({ google }: { google: string }) =>
  <>Вы выбрали Google <Strong>{google}</Strong>. Создайте новый аккаунт Steady или войдите в существующий, и этот Google привяжется к нему.</>;
export const ExistingText = ({ google }: { google: string }) =>
  <>Войдите, и Google <Strong>{google}</Strong> привяжется к вашему аккаунту.</>;
export const UnverifiedText = ({ google }: { google: string }) =>
  <>Подтвердите, что email этого Google ваш. Код из 6 цифр отправлен на <Strong>{google}</Strong>.</>;

// «Способы входа» of the account. No «G» here: Google allows it on its button only.
export function SignInMethods({ methods, setMethods, onPassword }: {
  methods: Methods; setMethods: (methods: Methods) => void; onPassword: () => void;
}) {
  const [unlinking, setUnlinking] = useState(false);
  const [taken, setTaken] = useState(false);
  const google = useGoogle("Не удалось привязать Google. Повторите попытку.", result =>
    result.answer === "taken" ? setTaken(true) : setMethods({ ...methods, google: result.email }));
  const last = !!methods.google && !methods.password;
  const row = (name: string, state: string, action: ReactNode) =>
    <li><span><strong>{name}</strong><small>{state}</small></span>{action}</li>;
  const act = (label: string, onClick: () => void, disabled = false) =>
    <Button type="button" variant={isPhonePreview ? "ghost" : "outline"} size="sm" disabled={disabled} onClick={onClick}>{label}</Button>;
  return (
    <>
      <ul className={isPhonePreview ? "sign-in-methods phone-settings-card" : "sign-in-methods"}>
        {row("Google", google.waiting ? "Продолжите в браузере" : methods.google ?? "Не привязан",
          google.waiting ? act("Отмена", google.cancel) :
            methods.google ? act("Отвязать…", () => setUnlinking(true), last) :
              act("Привязать", () => { setTaken(false); google.start(); }))}
        {row("Пароль", methods.password ? "Задан" : "Не задан", act(methods.password ? "Сменить…" : "Задать…", onPassword))}
      </ul>
      {last && <p className="sign-in-note">Google – единственный способ входа. Чтобы отвязать его, сначала задайте пароль.</p>}
      {taken && <Alert>Этот Google уже привязан к другому аккаунту. Выберите другой Google или отвяжите этот в том аккаунте.</Alert>}
      {google.error && <Alert>{google.error}</Alert>}
      <Dialog open={unlinking} onOpenChange={setUnlinking}>
        <DialogContent className="w-[min(24rem,calc(100vw-2rem))] gap-4">
          <DialogTitle>Отвязать Google?</DialogTitle>
          <DialogDescription>
            Войти через Google <Strong>{methods.google}</Strong> больше не получится. Все устройства, кроме этого, выйдут из аккаунта.
          </DialogDescription>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setUnlinking(false)}>Отмена</Button>
            <Button onClick={() => { setUnlinking(false); setMethods({ ...methods, google: null }); }}>Отвязать</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export const passwordTitle = (has: boolean) => has ? "Сменить пароль" : "Задать пароль";

// The password by the code from a letter: a password is set and changed the same way. sso closes the
// other devices then, as after «Восстановление пароля».
export function PasswordForm({ account, has, lead, submitClass, onDone }: {
  account: string; has: boolean; lead: (text: ReactNode) => ReactNode; submitClass: string; onDone: () => void;
}) {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(() => Date.now() + 60_000);
  return (
    <form className="grid gap-4" onSubmit={(event: FormEvent) => {
      event.preventDefault();
      if (code !== accountCode) return setError("Неверный или истёкший код");
      if (password.length >= 8) onDone();
    }}>
      {lead(<>Код из 6 цифр отправлен на <Strong>{account}</Strong>. С новым паролем остальные устройства выйдут из аккаунта.</>)}
      <Field id="method-code" label="Код">
        <Input id="method-code" autoFocus={!isPhonePreview} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="account-code" aria-invalid={!!error || undefined}
          value={code} onChange={event => { setCode(event.target.value.replace(/\D/g, "")); setError(null); }} />
      </Field>
      {error && <Alert>{error}</Alert>}
      <Field id="method-password" label="Новый пароль" hint="Не короче 8 символов">
        <Input id="method-password" type="password" autoComplete="new-password" required minLength={8} maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} />
      </Field>
      <Resend until={resendAt} send={() => setResendAt(Date.now() + 60_000)} />
      <Button type="submit" className={submitClass} disabled={code.length !== 6}>{passwordTitle(has)}</Button>
    </form>
  );
}
