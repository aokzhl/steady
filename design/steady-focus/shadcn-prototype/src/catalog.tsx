import { useState, type ReactNode } from "react";
import { Archive, Check, Hash, Palette, Pencil, Plus, Tag, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { projectPalette, projects, tags, type Project } from "./model";

// Projects and labels of the data space (#157–#159): what the sidebar, the menus and the pickers
// change. App keeps them in storage and the live catalog of model.ts in step.
export type CatalogActions = {
  createProject: (name: string, color?: string | null) => void;
  renameProject: (id: string, name: string) => void;
  setProjectColor: (id: string, color: string | null) => void;
  archiveProject: (id: string, archived: boolean) => void;
  renameLabel: (name: string, next: string) => void;
  deleteLabel: (name: string) => void;
  createLabel: (name: string) => string;
};

export const sameLabel = (a: string, b: string) => a.trim().toLocaleLowerCase("ru-RU") === b.trim().toLocaleLowerCase("ru-RU");

// Rename in place: Enter saves, Escape and an empty name cancel.
export function InlineName({ value, label, placeholder, icon, className, onDone }: {
  value: string; label: string; placeholder?: string; icon?: ReactNode; className?: string; onDone: (name: string | null) => void;
}) {
  const [name, setName] = useState(value);
  return (
    <div className={className ?? "side-edit"}>
      {icon}
      <Input
        autoFocus
        aria-label={label}
        placeholder={placeholder}
        value={name}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => onDone(name.trim() && name.trim() !== value ? name.trim() : null)}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); onDone(name.trim() && name.trim() !== value ? name.trim() : null); }
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onDone(null); }
        }}
      />
    </div>
  );
}

export function ProjectMenu({ project, actions, rename, open, onOpenChange, trigger }: {
  project: Project; actions: CatalogActions; rename: () => void;
  open?: boolean; onOpenChange?: (open: boolean) => void; trigger: ReactNode;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuItem onSelect={rename}><Pencil /> Переименовать</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger><Palette /> Цвет</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-44">
            <DropdownMenuRadioGroup value={project.color ?? "none"} onValueChange={(color) => actions.setProjectColor(project.id, color === "none" ? null : color)}>
              {projectPalette.map(([token, name]) => (
                <DropdownMenuRadioItem key={token} value={token}><span className="palette-dot" style={{ background: `var(--${token})` }} />{name}</DropdownMenuRadioItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuRadioItem value="none"><span className="palette-dot is-empty" />Без цвета</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => actions.archiveProject(project.id, true)}><Archive /> В архив</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function LabelMenu({ name, actions, rename, open, onOpenChange, trigger }: {
  name: string; actions: CatalogActions; rename: () => void;
  open?: boolean; onOpenChange?: (open: boolean) => void; trigger: ReactNode;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        <DropdownMenuItem onSelect={rename}><Pencil /> Переименовать</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => actions.deleteLabel(name)}><Trash2 /> Удалить</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Labels of a task: the assigned ones as chips, and a picker with search, matches and
// «Создать «…»» when no label has that name regardless of case (#159).
export function LabelPicker({ value, update, create }: { value: string[]; update: (tags: string[]) => void; create: (name: string) => string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const exact = tags.find((tag) => sameLabel(tag, query));
  const toggle = (tag: string) => update(value.includes(tag) ? value.filter((item) => item !== tag) : [...value, tag]);
  return (
    <div className="detail-section">
      <h3>Метки</h3>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((tag) => (
          <span className="label-chip" key={tag}>
            <Hash />{tag}
            <button type="button" aria-label={`Убрать метку ${tag}`} onClick={() => toggle(tag)}><X /></button>
          </span>
        ))}
        <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="xs" className="text-muted-foreground"><Plus /> Метка</Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-60 p-0">
            <Command>
              <CommandInput placeholder="Найти или создать метку" value={query} onValueChange={setQuery} />
              <CommandList>
                <CommandEmpty className="hidden" />
                <CommandGroup>
                  {tags.map((tag) => (
                    <CommandItem key={tag} value={tag} onSelect={() => toggle(tag)}>
                      <Tag className="text-muted-foreground" />{tag}
                      {value.includes(tag) && <Check className="ml-auto" />}
                    </CommandItem>
                  ))}
                  {query.trim() && !exact && (
                    <CommandItem forceMount value={`create:${query}`} onSelect={() => { update([...value, create(query.trim())]); setQuery(""); }}>
                      <Plus />Создать «{query.trim()}»
                    </CommandItem>
                  )}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

export const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? "Входящие";
