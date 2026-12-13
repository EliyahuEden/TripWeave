"use client";

import type { FormEvent } from "react";
import { tripReturn } from "./journey-routes";
import { PasswordField } from "./password-field";
import type { Trip } from "./types";

export type Limits = { daily_limit_minutes: number | null; preferred_daily_minutes: number | null };

/** The trip's daily activity limit and gentler preferred length, used by the schedule check. */
export function DailyLimitsForm({ trip, busy, onSave }: { trip: Trip; busy: boolean; onSave: (limits: Limits) => void }) {
  return <form onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSave({ daily_limit_minutes: Number(fields.get("limit")) || null, preferred_daily_minutes: Number(fields.get("preferred")) || null });
  }}>
    <p className="form-description">Limits apply to time spent on activities each day. The preferred duration flags a gentler pace.</p>
    <label>Daily activity limit in minutes<input name="limit" type="number" min="1" max="1440" defaultValue={trip.daily_limit_minutes ?? ""} /></label>
    <label>Preferred daily activity minutes<input name="preferred" type="number" min="1" max="1440" defaultValue={trip.preferred_daily_minutes ?? ""} /></label>
    <button className="button primary form-submit" disabled={busy}>Save daily limits</button>
  </form>;
}

/** Sign in, or create an account (which also keeps a guest's trips). */
export function AuthForm({ mode, busy, signInRequired, guest, onSubmit, onSwitch }: {
  mode: "sign-in" | "sign-up"; busy: boolean; signInRequired: boolean; guest: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void; onSwitch: () => void;
}) {
  return <form onSubmit={onSubmit}>
    {signInRequired && <p className="form-description">Sign in or create a verified account to save private trips.</p>}
    {mode === "sign-up" && guest && <p className="form-description">Your guest trips will move to this account.</p>}
    <label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label>
    <PasswordField key={mode} isNew={mode === "sign-up"} />
    <button className="button primary form-submit" disabled={busy}>{mode === "sign-in" ? "Sign in" : "Create account"}</button>
    <button type="button" className="button quiet" disabled={busy} onClick={onSwitch}>
      {mode === "sign-in" ? "Create an account" : "Use an existing account"}
    </button>
    {mode === "sign-in" && <a className="form-text-link" href="/account" onClick={() => {
      const current = window.location.pathname + window.location.search;
      const target = tripReturn(current) ?? tripReturn(new URL(window.location.href).searchParams.get("next"));
      if (target) sessionStorage.setItem("tripweave-account-return", target);
    }}>Forgot your password?</a>}
  </form>;
}
