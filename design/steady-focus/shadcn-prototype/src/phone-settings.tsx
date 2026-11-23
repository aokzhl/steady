import { useEffect, useId, useState } from "react";
import { Activity, ChevronRight, Info, Monitor, Moon, Paintbrush, Sun, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import "./phone-settings.css";

export const settingsTitles = {
  main: "Настройки",
  profile: "Профиль",
  appearance: "Внешний вид",
  about: "О Steady",
};
export type SettingsPage = keyof typeof settingsTitles;

const themes = [
  ["dark", "Тёмная", Moon],
  ["light", "Светлая", Sun],
  ["system", "Системная", Monitor],
] as const;
type Theme = (typeof themes)[number][0];

export function PhoneSettings({ page, onPageChange }: {
  page: SettingsPage;
  onPageChange: (page: SettingsPage) => void;
}) {
  const [theme, setTheme] = useState<Theme>("dark");
  const [profileName, setProfileName] = useState("");
  const profileField = useId();
  const themeGroup = useId();
  const initial = Array.from(profileName)[0]?.toLocaleUpperCase("ru");

  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    function applyTheme() {
      const dark = theme === "dark" || (theme === "system" && media.matches);
      const root = document.documentElement;
      root.dataset.colorTheme = dark ? "dark" : "light";
      root.classList.toggle("dark", dark);
    }
    applyTheme();
    if (theme !== "system") return;
    media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [theme]);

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
          <p>Гостевой профиль в этом макете</p>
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
          {themes.map(([id, label, Icon]) => (
            <label className="phone-settings-row" key={id}>
              <Icon aria-hidden="true" /><span>{label}</span>
              <input type="radio" name={themeGroup} value={id} checked={theme === id} onChange={() => setTheme(id)} />
            </label>
          ))}
        </fieldset>
      </section>
    );
  }

  if (page === "about") {
    return (
      <section className="phone-settings">
        <div className="phone-settings-card phone-settings-about">
          <span className="phone-settings-avatar"><Activity aria-hidden="true" /></span>
          <h2>Steady</h2>
          <p>Задачи, календарь и фокус</p>
        </div>
      </section>
    );
  }

  return (
    <section className="phone-settings">
      <Button variant="ghost" className="phone-settings-profile" aria-label={`Профиль: ${profileName || "Гость"}`} onClick={() => onPageChange("profile")}>
        <span className="phone-settings-avatar" aria-hidden="true">{initial ?? <UserRound />}</span>
        <span><strong>{profileName || "Гость"}</strong><small>Профиль Steady</small></span>
        <ChevronRight aria-hidden="true" />
      </Button>
      <div className="phone-settings-card">
        <Button variant="ghost" className="phone-settings-row" onClick={() => onPageChange("appearance")}>
          <Paintbrush aria-hidden="true" /><span>Внешний вид</span>
          <small>{themes.find(([id]) => id === theme)?.[1]}</small><ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <div className="phone-settings-card">
        <Button variant="ghost" className="phone-settings-row" onClick={() => onPageChange("about")}>
          <Info aria-hidden="true" /><span>О Steady</span><ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
}
