"use client";

import { endSession } from "../private-session";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { LinkShell, linkToken, watchLinkChange } from "../link-shell";
import { studioHref } from "../journey-routes";
import { ApiError, request, type Identity } from "../types";
import { PasswordField } from "../password-field";

type Invite = { trip_name: string; role: "viewer" | "editor"; expires_at: string };

export function JoinTrip() {
  const router = useRouter();
  const [invite, setInvite] = useState<(Invite & { token: string }) | null>(null);
  const [profile, setProfile] = useState<Identity | null>(null);
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const stopWatching = watchLinkChange();
    const token = linkToken();
    if (!token) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the invitation token from the address bar, which only exists in the browser
      setLoading(false);
      return stopWatching;
    }
    Promise.all([
      request<Invite>("/invitations/inspect", "POST", { token }),
      request<Identity>("/auth/me").catch(cause => {
        if (cause instanceof ApiError && cause.status === 401) return null;
        throw cause;
      }),
    ]).then(
      ([details, identity]) => { if (live) { setInvite({ ...details, token }); setProfile(identity); setLoading(false); } },
      cause => { if (live) { setError(cause instanceof ApiError && cause.status === 404 ? "" :
        "Could not load the invitation. Refresh to try again."); setLoading(false); } },
    );
    return () => { live = false; stopWatching(); };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not join the trip."); }
    finally { setBusy(false); }
  }

  function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => setProfile(await request<Identity>("/auth/" + mode, "POST", {
      email: fields.get("email"), password: fields.get("password"),
    })));
  }

  return <LinkShell><section className="link-card" aria-labelledby="join-title">
    <h1 id="join-title">{invite ? `Join ${invite.trip_name}` : "Trip invitation"}</h1>
    {loading ? <p role="status">Checking invitation…</p> : !invite ?
      !error && <p>This invitation is unavailable. Ask the trip owner for a new link.</p> : <>
        <p>{invite.role === "editor" ? "You’ve been invited to edit this itinerary." : "You’ve been invited to view this itinerary."}</p>
        {profile?.verification_required ? <p role="status">Check your email to verify your account. Reopen your invitation after you sign in.</p> : profile?.email ? <>
          <p>Accept as <strong>{profile.email}</strong>.</p>
          <div className="access-actions">
            <button className="button primary" disabled={busy} type="button" onClick={() => void run(async () => {
              const joined = await request<{ trip_id: string }>("/invitations/redeem", "POST", { token: invite.token });
              router.replace(studioHref(joined.trip_id));
            })}>Accept invitation</button>
            <button className="button quiet" disabled={busy} type="button" onClick={() => void run(async () => {
              await endSession();
              setProfile(null);
              setMode("login");
            })}>Use another account</button>
          </div>
        </> : <form className="link-form" onSubmit={authenticate}>
          <label>Email<input name="email" type="email" autoComplete="username" required /></label>
          <PasswordField key={mode} isNew={mode === "signup"} />
          <div className="access-actions">
            <button className="button primary" disabled={busy}>{mode === "signup" ? "Create account" : "Sign in"}</button>
            <button className="button quiet" type="button" disabled={busy} onClick={() => setMode(mode === "signup" ? "login" : "signup")}>
              {mode === "signup" ? "Use an existing account" : "Create an account"}
            </button>
          </div>
        </form>}
    </>}
    {error && <p className="message error" role="alert">{error}</p>}
    {!loading && !invite && <Link className="button secondary" href="/">Open TripWeave</Link>}
  </section></LinkShell>;
}
