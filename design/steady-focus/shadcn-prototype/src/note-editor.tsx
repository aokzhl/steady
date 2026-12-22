import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bold, Check, Highlighter, Link, List, ListOrdered } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { isPhonePreview } from "./preview-platform";

// The task note keeps a Markdown subset (#154): **bold**, ==highlight==, [links](url), «- » and
// «1. » lists, one line per paragraph. The editor shows it formatted; formatting comes from
// shortcuts and from the menu at the selected text, without a permanent toolbar (Q4 (#136)). The
// phone has a formatting bar over the keyboard instead, only while the note is edited (M10 (#136)).

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inlineHtml(text: string) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/==(.+?)==/g, "<mark>$1</mark>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

export function noteHtml(markdown: string) {
  const html: string[] = [];
  let list: "ul" | "ol" | null = null;
  for (const line of markdown.split("\n")) {
    const bullet = /^- (.*)$/.exec(line);
    const numbered = /^\d+\. (.*)$/.exec(line);
    const kind = bullet ? "ul" : numbered ? "ol" : null;
    if (list && kind !== list) { html.push(`</${list}>`); list = null; }
    if (kind && !list) { html.push(`<${kind}>`); list = kind; }
    const text = (bullet ?? numbered)?.[1] ?? line;
    html.push(kind ? `<li>${inlineHtml(text) || "<br>"}</li>` : `<div>${inlineHtml(text) || "<br>"}</div>`);
  }
  if (list) html.push(`</${list}>`);
  return markdown ? html.join("") : "";
}

function inlineMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (!(node instanceof HTMLElement)) return "";
  const inner = [...node.childNodes].map(inlineMarkdown).join("");
  switch (node.tagName) {
    case "STRONG": case "B": return inner ? `**${inner}**` : "";
    case "MARK": return inner ? `==${inner}==` : "";
    case "A": return `[${inner}](${node.getAttribute("href") ?? ""})`;
    case "BR": return "";
    default: return inner;
  }
}

function noteMarkdown(root: HTMLElement) {
  const lines: string[] = [];
  let inline = "";
  const flush = () => { if (inline) { lines.push(inline); inline = ""; } };
  for (const node of root.childNodes) {
    if (node instanceof HTMLElement && (node.tagName === "UL" || node.tagName === "OL")) {
      flush();
      [...node.children].forEach((item, index) => lines.push(`${node.tagName === "UL" ? "-" : `${index + 1}.`} ${inlineMarkdown(item)}`));
    } else if (node instanceof HTMLElement && (node.tagName === "DIV" || node.tagName === "P")) {
      flush();
      lines.push(inlineMarkdown(node));
    } else inline += inlineMarkdown(node);
  }
  flush();
  return lines.join("\n").replace(/\n+$/, "");
}

const formats = [
  { id: "bold", label: "Жирный", keys: "⌘B", icon: Bold },
  { id: "highlight", label: "Выделение", keys: "⌘⇧H", icon: Highlighter },
  { id: "link", label: "Ссылка", keys: "⌘⇧K", icon: Link },
  { id: "bullets", label: "Маркированный список", keys: "⌘⇧8", icon: List },
  { id: "numbers", label: "Нумерованный список", keys: "⌘⇧7", icon: ListOrdered },
] as const;
type Format = (typeof formats)[number]["id"];

function applyFormat(format: Format) {
  if (format === "bold") document.execCommand("bold");
  if (format === "bullets") document.execCommand("insertUnorderedList");
  if (format === "numbers") document.execCommand("insertOrderedList");
  if (format === "link") {
    const url = prompt("Адрес ссылки", "https://");
    if (url) document.execCommand("createLink", false, url);
  }
  if (format === "highlight") {
    const selection = getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const mark = document.createElement("mark");
    mark.append(range.extractContents());
    range.insertNode(mark);
    selection.selectAllChildren(mark);
  }
}

export type NoteStatus = "saved" | "saving" | "failed";

// «Сохраняется…» while typing, «Сохранено» after a short pause; «Не сохранено · Повторить» keeps
// the text in the editor when the write fails (#154).
export function NoteStatusLabel({ status, retry }: { status: NoteStatus; retry?: () => void }) {
  if (status === "failed") return (
    <span className="note-status text-destructive">Не сохранено · <button type="button" className="underline" onClick={retry}>Повторить</button></span>
  );
  return <span className="note-status">{status === "saved" && <Check />}{status === "saved" ? "Сохранено" : "Сохраняется…"}</span>;
}

export function NoteEditor({ value, onChange, label, readOnly = false, className, heading }: {
  value: string;
  onChange?: (value: string) => void;
  label: string;
  readOnly?: boolean;
  className?: string;
  heading?: (status: NoteStatus | null) => ReactNode;
}) {
  const editor = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ top: number; left: number } | null>(null);
  // The sheet that the phone bar sticks to while the note is edited.
  const [keyboardSheet, setKeyboardSheet] = useState<HTMLElement | null>(null);
  const [status, setStatus] = useState<NoteStatus | null>(value ? "saved" : null);
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The editor owns its DOM while it has focus; an outside change (another task, a reset draft)
  // replaces the content.
  useEffect(() => {
    const node = editor.current;
    if (node && document.activeElement !== node && noteMarkdown(node) !== value) node.innerHTML = noteHtml(value);
  }, [value]);

  useEffect(() => () => clearTimeout(saving.current), []);

  // The keyboard covers the lower part of the sheet; the note moves up above the bar.
  useEffect(() => {
    if (keyboardSheet) requestAnimationFrame(() => editor.current?.scrollIntoView({ block: "nearest" }));
  }, [keyboardSheet]);

  useEffect(() => {
    if (readOnly || isPhonePreview) return;
    function place() {
      const node = editor.current;
      const selection = getSelection();
      if (!node || !selection?.rangeCount || selection.isCollapsed || !node.contains(selection.anchorNode)) return setMenu(null);
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      setMenu({ top: rect.bottom + 6, left: rect.left + rect.width / 2 });
    }
    document.addEventListener("selectionchange", place);
    return () => document.removeEventListener("selectionchange", place);
  }, [readOnly]);

  function changed() {
    if (!editor.current) return;
    onChange?.(noteMarkdown(editor.current));
    setStatus("saving");
    clearTimeout(saving.current);
    saving.current = setTimeout(() => setStatus("saved"), 700);
  }

  function format(id: Format) {
    applyFormat(id);
    changed();
  }

  const body = (
    <div
      ref={editor}
      role="textbox"
      aria-multiline
      aria-label={label}
      aria-readonly={readOnly || undefined}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      data-placeholder="Добавить заметку"
      className={cn("note-editor", readOnly && "is-readonly", className)}
      onInput={changed}
      onFocus={(event) => {
        if (isPhonePreview && !readOnly) setKeyboardSheet(event.currentTarget.closest<HTMLElement>("[data-slot=sheet-content]"));
      }}
      onBlur={() => { setMenu(null); setKeyboardSheet(null); }}
      onClick={(event) => {
        const link = (event.target as HTMLElement).closest("a");
        if (link && (event.metaKey || readOnly)) open(link.href, "_blank", "noreferrer");
      }}
      onKeyDown={(event) => {
        // The formatting shortcuts stay in the editor; ⌘N and ⌘K of the app still work here.
        if (!event.metaKey && !event.ctrlKey) return;
        const key = event.key.toLowerCase();
        const id: Format | null = key === "b" && !event.shiftKey ? "bold" : !event.shiftKey ? null :
          key === "h" ? "highlight" : key === "k" ? "link" : event.code === "Digit8" ? "bullets" : event.code === "Digit7" ? "numbers" : null;
        if (!id) return;
        event.preventDefault();
        event.stopPropagation();
        format(id);
      }}
    />
  );

  return (
    <>
      {heading?.(status)}
      {body}
      {keyboardSheet && createPortal(
        <div className="note-keyboard" onMouseDown={(event) => event.preventDefault()}>
          <div className="note-keyboard-bar" role="toolbar" aria-label="Форматирование">
            {formats.map(({ id, label: name, icon: Icon }) => (
              <Button key={id} type="button" variant="ghost" size="icon" aria-label={name} onClick={() => format(id)}><Icon /></Button>
            ))}
            <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => editor.current?.blur()}>Готово</Button>
          </div>
          {/* The system keyboard that the bar sits on; the prototype only marks its place. */}
          <div className="note-keyboard-space" aria-hidden="true">Клавиатура</div>
        </div>,
        keyboardSheet,
      )}
      {menu && (
        <div className="note-menu" role="toolbar" aria-label="Форматирование" style={{ top: menu.top, left: menu.left }}
          onMouseDown={(event) => event.preventDefault()}>
          {formats.map(({ id, label: name, keys, icon: Icon }) => (
            <Tooltip key={id}>
              <TooltipTrigger asChild>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={name} aria-keyshortcuts={keys} onClick={() => format(id)}><Icon /></Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>{name} <kbd className="ml-1 opacity-70">{keys}</kbd></TooltipContent>
            </Tooltip>
          ))}
        </div>
      )}
    </>
  );
}
