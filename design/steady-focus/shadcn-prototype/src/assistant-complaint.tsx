// PROTOTYPE, throwaway: «Пожаловаться» under an answer of «Ассистент» (#390). The Mac asks in a dialog, the phone
// in a sheet; both keep what was typed until it is sent or closed.
import { useId, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Alert, Field } from "./account-dialog";
import type { Assistant, Turn } from "./assistant-engine";
import { isPhonePreview } from "./preview-platform";

const reasons = ["Оскорбительный или неприличный", "Опасный или вредный совет", "Неверный или выдуманный", "Не отвечает на мою просьбу", "Другое"];
const question = "Что не так с ответом?";
const sent = "Жалоба отправлена. Её прочитает команда Steady.";

export function Complaint({ turn, a }: { turn: Turn; a: Assistant }) {
  const [open, setOpen] = useState(false);
  if (turn.complained && !open) return <p className="as-muted">Жалоба отправлена</p>;
  return <>
    <Button size="xs" variant="ghost" className="as-complain" onClick={() => setOpen(true)}>Пожаловаться</Button>
    {open && <ComplaintForm offline={a.state === "offline"} onSent={() => a.complain(turn.id)} onClose={() => setOpen(false)} />}
  </>;
}

function ComplaintForm({ offline, onSent, onClose }: { offline: boolean; onSent: () => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [stage, setStage] = useState<"asks" | "sending" | "failed" | "sent">("asks");
  const id = useId();
  const sending = stage === "sending";
  const close = () => { if (!sending) onClose(); };
  function submit(event: FormEvent) {
    event.preventDefault();
    setStage("sending");
    setTimeout(() => {
      if (offline) return setStage("failed");
      setStage("sent");
      onSent();
    }, 1500);
  }
  const title = stage === "sent" ? "Спасибо" : "Пожаловаться на ответ";
  const fields = <>
    <Field id={id + "comment"} label="Комментарий">
      <Textarea id={id + "comment"} rows={3} className="resize-none" maxLength={1000} placeholder="Необязательно" disabled={sending} value={comment} onChange={event => setComment(event.target.value)} />
    </Field>
    <p className="as-complaint-note">Команда Steady получит и прочитает ваше сообщение, весь этот ответ, причину и комментарий. Остальной чат не отправится. Жалоба хранится 90 дней.</p>
    {stage === "failed" && <Alert>Нет сети, жалоба не отправлена. Причина и комментарий останутся здесь, пока окно открыто.</Alert>}
  </>;
  const verb = sending ? "Отправляем…" : stage === "failed" ? "Повторить" : "Отправить";

  if (isPhonePreview) return <Sheet open onOpenChange={next => { if (!next) close(); }}>
    <SheetContent side="bottom" showCloseButton={false} className="ios-task-sheet gap-0" onOpenAutoFocus={event => event.preventDefault()}>
      <SheetHeader className="flex-row items-center gap-2 border-b">
        <SheetTitle>{title}</SheetTitle>
        <SheetDescription className="sr-only">{stage === "sent" ? sent : question}</SheetDescription>
        <Button variant="ghost" size="icon" className="ml-auto" aria-label="Закрыть" disabled={sending} onClick={close}><X /></Button>
      </SheetHeader>
      {stage === "sent" ? <div className="as-complaint"><p>{sent}</p><Button onClick={onClose}>Готово</Button></div> :
        <form className="as-complaint" onSubmit={submit}>
          <h2 className="phone-settings-heading" id={id + "question"}>{question}</h2>
          <div className="phone-settings-card" role="radiogroup" aria-labelledby={id + "question"}>
            {reasons.map(one => <label className="phone-settings-row" key={one}><span>{one}</span>
              <input type="radio" name={id} disabled={sending} checked={reason === one} onChange={() => setReason(one)} /></label>)}
          </div>
          {fields}
          <Button type="submit" disabled={!reason || sending}>{verb}</Button>
        </form>}
    </SheetContent>
  </Sheet>;

  return <Dialog open onOpenChange={next => { if (!next) close(); }}>
    <DialogContent showCloseButton={false} className="max-w-sm gap-3 p-5">
      <DialogTitle className="text-base">{title}</DialogTitle>
      <DialogDescription className={stage === "sent" ? undefined : "sr-only"}>{stage === "sent" ? sent : question}</DialogDescription>
      {stage === "sent" ? <div className="mt-2 flex justify-end"><Button size="sm" onClick={onClose}>Готово</Button></div> :
        <form className="grid gap-4" onSubmit={submit}>
          <Field id={id + "reason"} label={question}>
            <Select value={reason} onValueChange={setReason} disabled={sending}>
              <SelectTrigger id={id + "reason"} className="w-full"><SelectValue placeholder="Выберите причину" /></SelectTrigger>
              <SelectContent>{reasons.map(one => <SelectItem key={one} value={one}>{one}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {fields}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={sending} onClick={close}>Отмена</Button>
            <Button type="submit" size="sm" disabled={!reason || sending}>{verb}</Button>
          </div>
        </form>}
    </DialogContent>
  </Dialog>;
}
