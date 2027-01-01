import { useId, useState, type ReactNode } from "react";
import { CircleUserRound, Monitor, Moon, Sun, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { PomodoroPlan } from "./model";
import { PomodoroSettingsDialog } from "./pomodoro-settings";
import { isPhonePreview } from "./preview-platform";
import { SignInMethods, type Methods } from "./sign-in-methods";
import { planSummary } from "./task-panels";

// «Настройки» of the MVP (M15 (#136)): the theme of the device, the profile name, the general pomodoro
// settings and the account. The phone shows them as a screen (#239), the Mac as a dialog from the
// account menu (#238).
export const themeOptions = [
  ["light", "Светлая", Sun],
  ["dark", "Тёмная", Moon],
  ["system", "Как в системе", Monitor],
] as const;
export type Theme = (typeof themeOptions)[number][0];

export function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.dataset.colorTheme = dark ? "dark" : "light";
  root.classList.toggle("dark", dark);
}

// The name of a guest stays on the device; an account syncs it (M15).
export const profileNote = (account: string | null) =>
  account ? "Синхронизируется с аккаунтом" : `Хранится только на этом ${isPhonePreview ? "телефоне" : "Mac"}`;

export const initialOf = (name: string) => Array.from(name)[0]?.toLocaleUpperCase("ru");

export type SettingsProps = {
  account: string | null;
  methods: Methods;
  setMethods: (methods: Methods) => void;
  onPassword: () => void;
  profileName: string;
  setProfileName: (name: string) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  plan: PomodoroPlan;
  setPlan: (plan: PomodoroPlan) => void;
  cycles: number;
  resetCycle: () => void;
  signIn: () => void;
  signOut: () => void;
  onClose: () => void;
  // PROTOTYPE: the section of «Ассистент» (#332); the approved mockup has none.
  assistant?: (close: () => void) => ReactNode;
};

// The Mac dialog keeps the layout of the account dialog (#125, #189): its width, the actions on the
// right with the main one last. The name and the theme apply on «Сохранить».
export function SettingsDialog({ account, methods, setMethods, onPassword, profileName, setProfileName, theme, setTheme, plan, setPlan, cycles, resetCycle, signIn, signOut, onClose, assistant }: SettingsProps) {
  const [name, setName] = useState(profileName);
  const [choice, setChoice] = useState<Theme>(theme);
  const [pomodoro, setPomodoro] = useState(false);
  const formId = useId();
  const nameId = useId();
  return (
    <>
      <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
        <DialogContent className="settings-dialog w-[min(24rem,calc(100vw-2rem))] gap-4" onOpenAutoFocus={event => event.preventDefault()}>
          <DialogTitle>Настройки</DialogTitle>
          <DialogDescription className="sr-only">Профиль, тема, помодоро и аккаунт</DialogDescription>
          <form id={formId} className="settings-sections" onSubmit={event => {
            event.preventDefault();
            setProfileName(name.trim());
            setTheme(choice);
            applyTheme(choice);
            onClose();
          }}>
            <section aria-labelledby={`${formId}-profile`}>
              <h3 id={`${formId}-profile`}>Профиль</h3>
              <div className="settings-profile">
                <span className="settings-avatar" aria-hidden="true">{initialOf(name.trim()) ?? <UserRound />}</span>
                <div className="grid gap-1.5">
                  <label htmlFor={nameId} className="text-sm font-medium">Имя профиля</label>
                  <Input id={nameId} autoComplete="nickname" maxLength={48} placeholder="Гость" value={name} onChange={event => setName(event.target.value)} />
                  <p className="text-xs text-muted-foreground">{profileNote(account)}</p>
                </div>
              </div>
            </section>
            <section aria-labelledby={`${formId}-theme`}>
              <h3 id={`${formId}-theme`}>Внешний вид</h3>
              <div className="filter-segment settings-theme" role="radiogroup" aria-label="Тема">
                {themeOptions.map(([id, label]) => (
                  <Button key={id} type="button" variant={choice === id ? "secondary" : "ghost"} size="sm" role="radio" aria-checked={choice === id}
                    onClick={() => setChoice(id)}>{label}</Button>
                ))}
              </div>
            </section>
            <section aria-labelledby={`${formId}-pomodoro`}>
              <h3 id={`${formId}-pomodoro`}>Помодоро</h3>
              <div className="settings-line">
                <span>{planSummary(plan)}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => setPomodoro(true)}>Параметры помодоро…</Button>
              </div>
            </section>
            {assistant && (
              <section aria-labelledby={`${formId}-assistant`}>
                <h3 id={`${formId}-assistant`}>Ассистент</h3>
                {assistant(onClose)}
              </section>
            )}
            <section aria-labelledby={`${formId}-account`}>
              <h3 id={`${formId}-account`}>Аккаунт</h3>
              {account ? (
                <div className="settings-line">
                  <span className="flex min-w-0 items-center gap-2"><CircleUserRound className="size-4 flex-none text-muted-foreground" aria-hidden />{account}</span>
                  <Button type="button" variant="outline" size="sm" onClick={signOut}>Выйти</Button>
                </div>
              ) : (
                <div className="settings-line">
                  <span>Гость: данные только на этом Mac</span>
                  <Button type="button" variant="outline" size="sm" onClick={signIn}>Войти</Button>
                </div>
              )}
            </section>
            {account && (
              <section aria-labelledby={`${formId}-methods`}>
                <h3 id={`${formId}-methods`}>Способы входа</h3>
                <SignInMethods methods={methods} setMethods={setMethods} onPassword={onPassword} />
              </section>
            )}
          </form>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Отмена</Button>
            <Button type="submit" form={formId}>Сохранить</Button>
          </div>
        </DialogContent>
      </Dialog>
      {pomodoro && (
        <PomodoroSettingsDialog initialPlan={plan} cycle={{ cycles, reset: resetCycle }}
          onClose={() => setPomodoro(false)} onSave={value => { setPlan(value); setPomodoro(false); }} />
      )}
    </>
  );
}
