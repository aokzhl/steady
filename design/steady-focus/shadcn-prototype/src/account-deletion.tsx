import { useState, type FormEvent, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toolName, type Focus } from "./focus-state";
import { newTask, today, keyOf } from "./model";
import { isPhonePreview } from "./preview-platform";
import { readPreviewStorage } from "./storage";

// The deletion of an account (#389, #390): what the Mac dialog and the phone page share. The prototype has no
// sso: the password is `accountPassword`, the fifth wrong one in a row closes the attempts, and the preview
// storage makes the network (`account-offline`) or the answer (`account-silent`) fail.
export const accountPassword = "steady-2026";
const attemptLimit = 5;
export const deviceName = isPhonePreview ? "этом телефоне" : "этом Mac";

const problems = {
  password: "Неверный пароль. Аккаунт не удалён.",
  attempts: "Слишком много попыток, аккаунт не удалён. Повторите через 15 мин.",
  offline: "Нет сети. Удалить аккаунт можно, когда она появится.",
  // The request may have reached sso, so it does not promise that nothing has happened.
  silent: "Сервер не отвечает, и неизвестно, удалён ли аккаунт. Повторите попытку.",
};
type Problem = keyof typeof problems;

export function useDeletion(onDeleted: () => void) {
  const [password, setPassword] = useState("");
  const [known, setKnown] = useState(accountPassword);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [wrong, setWrong] = useState(0);
  const [deleting, setDeleting] = useState(false);
  return {
    password, deleting, problem,
    text: problem && problems[problem],
    blocked: problem === "offline" || problem === "attempts",
    type: (value: string) => { setPassword(value); if (problem === "password" || problem === "silent") setProblem(null); },
    // Without the network the page says so before the password is typed.
    open: () => { setPassword(""); if (problem !== "attempts") setProblem(readPreviewStorage("account-offline", false) ? "offline" : null); },
    // «Забыли пароль?» comes back with the new password in the field.
    reset: (next: string) => { setKnown(next); setPassword(next); setProblem(null); setWrong(0); },
    start: (event: FormEvent) => {
      event.preventDefault();
      setDeleting(true);
      setProblem(null);
      setTimeout(() => {
        setDeleting(false);
        if (readPreviewStorage("account-silent", false)) return setProblem("silent");
        if (password === known) return onDeleted();
        setPassword("");
        setWrong(wrong + 1);
        setProblem(wrong + 1 >= attemptLimit ? "attempts" : "password");
      }, 1500);
    },
  };
}
export type Deletion = ReturnType<typeof useDeletion>;

// What goes and what stays, drawn as the consent of «Ассистент».
export function DeletionFacts({ session }: { session: Focus["session"] }) {
  return (
    <dl className="deletion-facts">
      <dt>Что исчезнет</dt>
      <dd>Задачи и заметки, проекты и метки, результаты фокуса, чаты с Ассистентом, имя профиля и настройки</dd>
      {session && <><dt>Идущая сессия</dt><dd>{toolName(session.tool)} «{session.title}» остановится, время не сохранится</dd></>}
      <dt>На всех устройствах</dt>
      <dd>Steady выйдет из аккаунта и сотрёт его данные, неотправленные изменения тоже</dd>
      <dt>Что останется</dt>
      <dd>Гостевые данные на ваших устройствах</dd>
    </dl>
  );
}

export const DeletionLead = ({ email }: { email: string }) =>
  <>Аккаунт <strong className="text-foreground">{email}</strong> удалится сразу. Вернуть его и данные нельзя.</>;
export const DeletedLead = ({ email }: { email: string }) =>
  <>Данные аккаунта <strong className="text-foreground">{email}</strong> стёрты на {deviceName} и удаляются с серверов Steady. Вы снова гость, гостевые данные на месте.</>;

// The account was deleted elsewhere, or here after an answer that was lost: it does not say where.
export function DeletedElsewhere({ email, onClose }: { email: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent showCloseButton={false} className="max-w-sm gap-3 p-5">
        <DialogTitle className="text-base">Аккаунт удалён</DialogTitle>
        <DialogDescription>
          Аккаунта <strong className="text-foreground">{email}</strong> больше нет, и Steady вышел из него. Его данные стёрты на {deviceName}, неотправленные
          изменения тоже. Вы снова гость, гостевые данные на месте.
        </DialogDescription>
        <div className="mt-2 flex justify-end gap-2"><Button type="button" size="sm" onClick={onClose}>Готово</Button></div>
      </DialogContent>
    </Dialog>
  );
}

// The guest whom the deleted account leaves behind has tasks of their own.
export const guestTasks = () => ["Купить билеты в театр", "Полить цветы"].map(title => {
  const task = newTask(title);
  return { ...task, schedule: { ...task.schedule, date: keyOf(today) } };
});

// The policy is a page of the internet, whose address is not known yet: here the link opens nothing.
export function PolicyLink({ children, icon = false }: { children: ReactNode; icon?: boolean }) {
  return <Button type="button" variant="link" size="sm" className="policy-link" title="Откроется в браузере">{children}{icon && <ExternalLink aria-hidden="true" />}</Button>;
}
export const policyName = "Политика конфиденциальности";
