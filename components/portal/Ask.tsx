"use client";
import { useEffect, useRef, useState } from "react";

type Question = {
  title: string;
  detail?: string;
  confirm: string;
  /** Asks for a typed answer as well as a yes. */
  reply?: { label: string; value?: string; maxLength?: number };
};
type Pending = Question & { answer: (value: string | null) => void };
let show: ((question: Pending) => void) | null = null;

/** Asks in the portal's own window. Resolves to null when dismissed, otherwise to the typed answer (or "yes"). */
export function ask(question: Question): Promise<string | null> {
  return new Promise(resolve => show ? show({ ...question, answer: resolve }) : resolve(null));
}

/** Rendered once by the portal's frame. */
export function AskHost() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [question, setQuestion] = useState<Pending | null>(null);
  useEffect(() => {
    show = next => setQuestion(current => { current?.answer(null); return next; });
    return () => { show = null; };
  }, []);
  useEffect(() => { if (question && !dialog.current?.open) dialog.current?.showModal(); }, [question]);
  if (!question) return null;
  const finish = (value: string | null) => { question.answer(value); setQuestion(null); };
  return <dialog ref={dialog} className="portal-project-dialog portal-ask" aria-labelledby="portal-ask-title"
    onCancel={event => { event.preventDefault(); finish(null); }}
    onClick={event => { if (event.target === event.currentTarget) finish(null); }}>
    <form className="portal-project-dialog-body" data-ask onSubmit={event => {
      event.preventDefault();
      const typed = String(new FormData(event.currentTarget).get("reply") || "").trim();
      if (!question.reply) finish("yes");
      else if (typed) finish(typed);
    }}>
      <h2 id="portal-ask-title">{question.title}</h2>
      {question.detail && <p>{question.detail}</p>}
      {question.reply && <label>{question.reply.label}<input name="reply" defaultValue={question.reply.value} required maxLength={question.reply.maxLength || 2000} autoFocus autoComplete="off" /></label>}
      <div className="portal-dialog-footer"><button type="button" className="secondary" onClick={() => finish(null)}>Cancel</button><button autoFocus={!question.reply}>{question.confirm}</button></div>
    </form>
  </dialog>;
}
