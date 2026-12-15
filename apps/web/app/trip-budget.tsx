"use client";

import Link from "next/link";
import { CirclePlus, Pencil, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { dateLabel, request, type Trip } from "./types";

export const currencies = ["EUR", "GBP", "USD", "ILS", "CAD", "AUD", "NZD", "JPY", "CNY", "HKD", "SGD", "KRW", "THB", "INR", "AED", "TRY", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "BGN", "MXN", "BRL", "ZAR"] as const;
const categories = ["Flights", "Lodging", "Transport", "Food", "Activities", "Other"] as const;
export type Currency = typeof currencies[number];
type Expense = { id: string; date: string; payee: string; category: typeof categories[number]; amount_minor: number };
type Budget = { revision: number; currency: Currency; target_minor: number | null; expenses: Expense[] };

function minorUnits(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function TripBudget({ trip }: { trip: Trip }) {
  const path = "/trips/" + trip.id + "/budget";
  const [budget, setBudget] = useState<Budget>();
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [expenseForm, setExpenseForm] = useState<"new" | Expense>();
  const [removeId, setRemoveId] = useState<string>();

  useEffect(() => {
    let current = true;
    request<Budget>(path).then(result => { if (current) setBudget(result); },
      cause => { if (current) setFailure(cause instanceof Error ? cause.message : "Could not load the budget."); });
    return () => { current = false; };
  }, [path, reload]);

  async function save(next: Budget) {
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      setBudget(await request<Budget>(path, "PUT", next));
      setNotice("Budget saved.");
      return true;
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Could not save the budget.");
      return false;
    } finally { setBusy(false); }
  }

  function refresh() {
    setFailure("");
    setBudget(undefined);
    setReload(value => value + 1);
  }

  if (!budget) return failure ? <div className="atlas-panel"><p role="alert">{failure}</p>
    <button className="button secondary" onClick={refresh}>Reload budget</button></div> : <p role="status">Loading budget…</p>;

  const locked = trip.archived || busy;
  const total = budget.expenses.reduce((sum, expense) => sum + expense.amount_minor, 0);
  const remaining = budget.target_minor === null ? null : budget.target_minor - total;
  const progress = budget.target_minor === null ? null : Math.round(total / budget.target_minor * 100);
  const format = new Intl.NumberFormat(undefined, { style: "currency", currency: budget.currency });
  const money = (value: number) => format.format(value / 100);

  function submitExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!budget || !expenseForm) return;
    const data = new FormData(event.currentTarget);
    const amount = minorUnits(data.get("amount"));
    if (!amount) { setFailure("Enter a positive amount with up to two decimal places."); return; }
    const expense = {
      id: expenseForm === "new" ? crypto.randomUUID() : expenseForm.id, date: String(data.get("date")), payee: String(data.get("payee")),
      category: data.get("category") as Expense["category"], amount_minor: amount,
    };
    const expenses = expenseForm === "new" ? [...budget.expenses, expense] :
      budget.expenses.map(item => item.id === expense.id ? expense : item);
    void save({ ...budget, expenses }).then(saved => {
      if (saved) setExpenseForm(undefined);
    });
  }

  return <>
    <div className="budget-grid">
      <section className="atlas-panel budget-target" aria-labelledby="budget-summary">
        <h2 id="budget-summary">Budget summary</h2>
        <dl className="budget-totals"><div><dt>Total spent</dt><dd>{money(total)}</dd></div>
          <div><dt>Target</dt><dd>{budget.target_minor === null ? "—" : money(budget.target_minor)}</dd></div></dl>
        {progress !== null && <div className="budget-progress">
          <progress max={100} value={Math.min(100, progress)} aria-label="Share of target spent" />
          <p>{progress}% of target spent · {remaining !== null && remaining < 0 ? money(-remaining) + " over" : money(remaining ?? 0) + " remaining"}</p>
        </div>}
        <form key={budget.revision} className="atlas-form" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const value = data.get("target");
          const target = minorUnits(value);
          if (value && !target) { setFailure("Enter a positive target with up to two decimal places."); return; }
          const currency = (data.get("currency") ?? budget.currency) as Currency;
          void save({ ...budget, target_minor: target, currency });
        }}>
          <div className="atlas-fields">
            <label>Target budget<input name="target" type="number" inputMode="decimal" min="0.01" max="100000000" step="0.01"
              defaultValue={budget.target_minor === null ? "" : budget.target_minor / 100} disabled={locked} /></label>
            <label>Currency<select name="currency" defaultValue={budget.currency} disabled={locked || budget.expenses.length > 0}>
              {currencies.map(currency => <option key={currency}>{currency}</option>)}
            </select></label>
          </div>
          {budget.expenses.length > 0 && <small>Currency stays fixed while this budget has expenses.</small>}
          <button className="button secondary" disabled={locked}>Save budget</button>
        </form>
      </section>
      <section className="atlas-panel budget-categories" aria-labelledby="spending-category">
        <h2 id="spending-category">Spending by category</h2>
        <ul>{categories.map(category => {
          const spent = budget.expenses.filter(expense => expense.category === category)
            .reduce((sum, expense) => sum + expense.amount_minor, 0);
          return <li key={category}><span>{category}</span>
            <progress max={total || 1} value={spent} aria-label={category + " share of spending"} />
            <strong>{money(spent)}</strong></li>;
        })}</ul>
      </section>
      <section className="atlas-panel budget-expenses" aria-labelledby="expense-heading">
        <div className="atlas-panel-heading"><h2 id="expense-heading">Expenses</h2>
          <button className="button primary" aria-expanded={expenseForm === "new"} aria-controls="add-expense-fields"
            onClick={() => setExpenseForm(value => value === "new" ? undefined : "new")} disabled={locked || budget.expenses.length >= 200}>
            <CirclePlus size={16} aria-hidden="true" /> Add expense
          </button></div>
        <div id="add-expense-fields" hidden={!expenseForm}>{expenseForm && <form
          key={expenseForm === "new" ? "new" : expenseForm.id} className="atlas-form budget-add" onSubmit={submitExpense}>
          <h3>{expenseForm === "new" ? "New expense" : "Edit expense"}</h3>
          <label>Payee or description<input name="payee" maxLength={120} defaultValue={expenseForm === "new" ? "" : expenseForm.payee} required /></label>
          <div className="atlas-fields">
            <label>Expense date<input name="date" type="date" defaultValue={expenseForm === "new" ? trip.start_date : expenseForm.date} required /></label>
            <label>Amount ({budget.currency})<input name="amount" inputMode="decimal" type="number" min="0.01" max="100000000" step="0.01" defaultValue={expenseForm === "new" ? "" : expenseForm.amount_minor / 100} required /></label>
          </div>
          <label>Expense category<select name="category" defaultValue={expenseForm === "new" ? "Other" : expenseForm.category}>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
          <div className="journey-actions">
            <button className="button primary" disabled={locked}>Save expense</button>
            <button className="button quiet" type="button" disabled={busy} onClick={() => setExpenseForm(undefined)}>Cancel</button>
          </div>
        </form>}</div>
        {budget.expenses.length ? <ul className="expense-list">
          {[...budget.expenses].sort((a, b) => b.date.localeCompare(a.date)).map(expense => <li key={expense.id}>
            <div><strong>{expense.payee}</strong><small>{dateLabel(expense.date, { month: "short", day: "numeric", year: "numeric" })} · {expense.category}</small></div>
            <strong>{money(expense.amount_minor)}</strong>
            <div className="expense-actions">
              <button type="button" className="icon-button" aria-label={"Edit expense " + expense.payee} disabled={locked}
                onClick={() => { setExpenseForm(expense); setRemoveId(undefined); }}><Pencil size={16} aria-hidden="true" /></button>
              <button type="button" className="icon-button" aria-label={"Remove expense " + expense.payee} disabled={locked}
                onClick={() => setRemoveId(expense.id)}><Trash2 size={16} aria-hidden="true" /></button>
            </div>
            {removeId === expense.id && <div className="journey-actions expense-confirm">
              <span>Remove this expense?</span>
              <button type="button" className="button secondary danger" disabled={locked} onClick={() => void save({
                ...budget, expenses: budget.expenses.filter(item => item.id !== expense.id),
              }).then(saved => {
                if (saved) {
                  setRemoveId(undefined);
                  if (expenseForm !== "new" && expenseForm?.id === expense.id) setExpenseForm(undefined);
                }
              })}>Confirm removal</button>
              <button type="button" className="button quiet" disabled={busy} onClick={() => setRemoveId(undefined)}>Keep expense</button>
            </div>}
          </li>)}
        </ul> : <p className="atlas-muted">No expenses recorded.</p>}
        {budget.expenses.length >= 200 && <p>200 expenses recorded. Remove an expense before adding another.</p>}
      </section>
    </div>
    {trip.stages.length > 0 && <section className="atlas-panel budget-route" aria-label="Trip stages"><h2>Trip stages</h2>
      <ol>{trip.stages.map(stage => <li key={stage.start_date}><Link href={"/trips/" + trip.id + "/stages"}>
        <strong>{stage.destination}</strong><small>{dateLabel(stage.start_date, { month: "short", day: "numeric" })} – {dateLabel(stage.end_date, { month: "short", day: "numeric" })}</small>
      </Link></li>)}</ol></section>}
    {failure && <div className="atlas-feedback"><p role="alert" className="message error">{failure}</p>
      <button className="button secondary" onClick={refresh}>Reload budget</button></div>}
    {notice && <p className="message" role="status">{notice}</p>}
  </>;
}
