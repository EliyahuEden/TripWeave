"use client";

import { Send } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { dateLabel, type Category } from "./types";

type Stop = { id: string; day: number; name: string; category: Category; locked?: boolean };
type Day = { name: string; date?: string; protected?: boolean };
export type ItineraryChange = { kind: "remove"; stop: Stop } | { kind: "move"; stop: Stop; day: number } |
  { kind: "add"; name: string; day: number; category: Category };
type Answer = { text: string; change?: ItineraryChange; source?: string };
const clean = (value: string) => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
  .replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
const dayExpression = /\b(?:day\s*(\d{1,2})|(monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:20\d\d-\d\d-\d\d))\b/gi;
const stopLabel = (stop: Stop) => `${stop.name} (Day ${stop.day})`;
const editVerb = /^(?:please\s+)?(?:(?:could|can|would) you\s+)?(?:please\s+)?(add|include|remove|drop|delete|move|reschedule)\s+(.+)/i;
const example = "Try asking what’s planned, where to eat, or say “Move [stop] to Day 2”, “Remove [stop]”, or “Add [place] on Day 2”.";

function answer(prompt: string, days: Day[], current: number, stops: Stop[], editable: boolean): Answer {
  const refs = [...prompt.matchAll(dayExpression)];
  const numbers = refs.map(item => {
    if (item[1]) return Number(item[1]);
    const matches = days.flatMap((day, index) => day.date && (day.date === item[0] || (item[2] &&
      dateLabel(day.date, { weekday: "long" }).toLowerCase() === item[2].toLowerCase())) ? [index + 1] : []);
    return matches.length === 1 ? matches[0] : 0;
  });
  if (numbers.some(day => day < 1 || day > days.length)) return { text: `Which trip day do you mean? Use Day 1 to Day ${days.length}.` };
  const selected = numbers.at(-1) ?? current;
  const destination = days[selected - 1];
  const edit = prompt.match(editVerb);
  if (edit) {
    if (!editable) return { text: "You can ask about this itinerary. Editing requires access to the trip." };
    const verb = edit[1].toLowerCase();
    const name = edit[2].replace(/\s+(?:(?:to|on|from|for|in)\s+)?(?:day\s*\d{1,2}|monday|tuesday|wednesday|thursday|friday|saturday|sunday|20\d\d-\d\d-\d\d)\b/gi, "")
      .replace(/^["“']|[.!?"”']+$/g, "").trim();
    const target = clean(name);
    if (!target) return { text: "Which place should I change? Include its name." };
    if (verb === "add" || verb === "include") {
      if (destination.protected) return { text: `Day ${selected} is reserved for travel or rest. Choose another day.` };
      if (stops.some(stop => stop.day === selected && clean(stop.name) === target)) return { text: `${name} already appears on Day ${selected}.` };
      const category: Category = /\b(restaurant|cafe|lunch|dinner|breakfast|brunch|bakery)\b/i.test(target) ? "Food" : "Sightseeing";
      return { text: `Add ${name} to Day ${selected} in ${destination.name} as a manual stop?`,
        change: { kind: "add", day: selected, category, name: name.slice(0, 120) } };
    }
    const moving = verb === "move" || verb === "reschedule";
    if (moving && !numbers.length) return { text: "Which day should I move it to? Include the destination day." };
    const sourceDay = moving ? numbers.length > 1 ? numbers[0] : undefined : numbers[0];
    const scope = sourceDay ? stops.filter(stop => stop.day === sourceDay) : stops;
    const exact = scope.filter(stop => clean(stop.name) === target);
    const matches = exact.length ? exact : scope.filter(stop => clean(stop.name).includes(target));
    if (matches.length !== 1) return { text: matches.length ? `Which stop? ${matches.slice(0, 8).map(stopLabel).join(", ")}.` : `I couldn’t find ${name} in the itinerary.` };
    const stop = matches[0];
    if (stop.locked) return { text: `${stop.name} is locked. Unlock it in the itinerary first.` };
    if (!moving) return { text: `Remove ${stopLabel(stop)}?`, change: { kind: "remove", stop } };
    if (destination.protected || stop.day === selected) return { text: destination.protected ? `Day ${selected} is reserved for travel or rest. Choose another day.` : `${stop.name} is already on Day ${selected}.` };
    return { text: `Move ${stop.name} from Day ${stop.day} to Day ${selected}?`, change: { kind: "move", stop, day: selected } };
  }

  const food = /\b(eat|food|meals?|restaurants?|cafes?|lunch|dinner|breakfast)\b/i.test(prompt);
  const onDay = stops.filter(stop => stop.day === selected);
  if (food) {
    const meals = onDay.filter(stop => stop.category === "Food");
    const text = meals.length ? `Day ${selected} food ideas: ${meals.map(stop => stop.name).join(" · ")}.` :
      `No meals are planned for Day ${selected}. Look for places to eat near ${onDay[0]?.name ?? destination.name}.`;
    return { text, source: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`restaurants near ${onDay[0]?.name ?? ""} ${destination.name}`)}` };
  }
  if (/\b(whole trip|every day|all days|overview|summari[sz]e .*trip)\b/i.test(prompt) && !refs.length) {
    return { text: days.map((day, index) => `Day ${index + 1} · ${day.name}: ${stops.filter(stop => stop.day === index + 1)
      .map(stop => stop.name).join(", ") || (day.protected ? "Travel or rest" : "Open")}`).join("\n") };
  }
  if (refs.length || /\b(planned|itinerary|what.*do|what.*see|what.*visit|what.*next)\b/i.test(prompt)) {
    return { text: `Day ${selected} · ${destination.name}: ${onDay.map(stop => stop.name).join(" · ") || (destination.protected ? "Reserved for travel or rest" : "No stops planned yet")}.` };
  }
  return { text: example };
}

export function ItineraryChat({ days, current, stops, editable, busy, revision, onApply, children }: {
  days: Day[]; current: number; stops: Stop[]; editable: boolean; busy: boolean; revision: number;
  onApply: (change: ItineraryChange) => Promise<boolean>; children?: ReactNode;
}) {
  const [prompt, setPrompt] = useState("");
  const [log, setLog] = useState<{ prompt: string; answer: Answer }[]>([]);
  const [pending, setPending] = useState<{ change: ItineraryChange; revision: number }>();
  const [status, setStatus] = useState("");
  const transcript = useRef<HTMLDivElement>(null);
  const suggestions = [`What is planned for Day ${current}?`, `Where should we eat on Day ${current}?`, "Give me an overview of the whole trip"];

  function send(text: string) {
    if (!text.trim()) return;
    const reply = answer(text.trim(), days, current, stops, editable);
    setLog(previous => [...previous.slice(-9), { prompt: text.trim(), answer: reply }]);
    setPending(reply.change ? { change: reply.change, revision } : undefined);
    setStatus("");
    setPrompt("");
    requestAnimationFrame(() => transcript.current?.lastElementChild?.scrollIntoView({ block: "nearest" }));
  }

  function ask(event: FormEvent) {
    event.preventDefault();
    send(prompt);
  }

  async function apply() {
    if (!pending) return;
    if (revision !== pending.revision) { setPending(undefined); setStatus("The itinerary has changed. Ask again to review the latest version."); return; }
    const success = await onApply(pending.change);
    if (success) setPending(undefined);
    setStatus(success ? "Itinerary updated." : "The change couldn’t be saved. Check the itinerary before retrying.");
  }

  return <section className="tp-chat" aria-label="Itinerary chat">
    <div className="tp-chat-scroll">
      <h2 className="sr-only">Ask about your trip</h2>
      {!log.length && <p className="tp-chat-intro">The AI assistant is off on this server. These commands still work: ask what’s on a day or where to eat, or say Add, Move or Remove a stop.</p>}
      <div ref={transcript} className="itinerary-chat-log" role="log" aria-label="Conversation">
        {log.map((entry, index) => <div key={index} className="tp-chat-turn">
          <p className="itinerary-chat-prompt">{entry.prompt}</p>
          <div className="tp-chat-answer"><p>{entry.answer.text}</p>
            {entry.answer.source && <a href={entry.answer.source} target="_blank" rel="noreferrer">Find restaurants nearby</a>}</div>
        </div>)}
      </div>
      {pending && <div className="journey-actions tp-chat-pending"><button className="button primary" type="button" disabled={busy || !editable}
        onClick={() => void apply()}>Apply change</button><button className="button quiet" type="button" disabled={busy}
        onClick={() => { setPending(undefined); setStatus("Change dismissed."); }}>Dismiss</button></div>}
      {status && <p role="status" className="tp-chat-status">{status}</p>}
      <ul className="tp-chat-suggestions" aria-label="Suggested questions">
        {suggestions.map(text => <li key={text}><button type="button" disabled={busy} onClick={() => send(text)}>
          <span>{text}</span><Send size={16} aria-hidden="true" /></button></li>)}
      </ul>
      {children}
    </div>
    <form onSubmit={ask} className="tp-chat-composer">
      <label><span className="sr-only">Ask about the itinerary</span><input placeholder="Try: What is planned for Day 1?" required maxLength={500}
        value={prompt} onChange={event => setPrompt(event.target.value)} /></label>
      <button className="tp-send" type="submit" disabled={busy || !prompt.trim()} aria-label="Send message"><Send size={16} aria-hidden="true" /></button>
    </form>
  </section>;
}
