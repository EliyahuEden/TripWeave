"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { LinkShell, watchLinkChange } from "../link-shell";
import { tripReturn } from "../journey-routes";
import { request, signedIn } from "../types";
import { PasswordField } from "../password-field";

export function AccountLinks() {
  const router = useRouter();
  const [link, setLink] = useState<{ purpose: "confirm" | "reset"; token: string }>();
  const [purpose, setPurpose] = useState<"confirm" | "reset">("reset");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const match = /^(confirm|reset)\.([0-9a-f]{64})$/.exec(window.location.hash.slice(1));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the link token from the address bar, which only exists in the browser
    if (match) setLink({ purpose: match[1] === "confirm" ? "confirm" : "reset", token: match[2] });
    // Someone already signed in has nothing to recover: their account is in Settings.
    else void signedIn().then(known => { if (known) router.replace("/settings"); }, () => {});
    return watchLinkChange();
  }, [router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    const data = new FormData(event.currentTarget);
    try {
      if (link) {
        await request("/auth/complete/" + link.purpose, "POST", { token: link.token, password: data.get("password") });
        const next = tripReturn(sessionStorage.getItem("tripweave-account-return"));
        sessionStorage.removeItem("tripweave-account-return");
        router.replace(next ?? "/trips");
      } else {
        await request("/auth/account-link/" + purpose, "POST", { email: data.get("email") });
        setStatus("If the account is eligible, a link will arrive by email.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not complete your request.");
    } finally { setBusy(false); }
  }

  const title = link ? link.purpose === "confirm" ? "Verify your email" : "Set a new password" :
    purpose === "confirm" ? "Request a verification link" : "Recover your account";
  return <LinkShell><section className="link-card" aria-labelledby="account-title">
    <h1 id="account-title">{title}</h1>
    <form className="link-form" onSubmit={submit}>
      {link ? <PasswordField label="New password" isNew /> :
        <label>Account email<input name="email" type="email" autoComplete="email" required /></label>}
      <div className="access-actions">
        <button className="button primary" disabled={busy}>{link ? "Save password and sign in" : "Send account link"}</button>
        {!link && <button className="button quiet" disabled={busy} type="button" onClick={() => {
          setPurpose(purpose === "reset" ? "confirm" : "reset");
          setStatus("");
          setError("");
        }}>{purpose === "reset" ? "Resend verification" : "Reset password instead"}</button>}
      </div>
    </form>
    {status && <p className="message" role="status">{status}</p>}
    {error && <p className="message error" role="alert">{error}</p>}
    <Link className="button quiet" href="/">Back to TripWeave</Link>
  </section></LinkShell>;
}
