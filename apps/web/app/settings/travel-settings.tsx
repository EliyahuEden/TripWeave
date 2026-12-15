"use client";

import { endSession } from "../private-session";

import { AtlasLoading } from "../atlas-feedback";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { UserRound } from "lucide-react";
import { currencies, type Currency } from "../trip-budget";
import { TimeZoneOptions } from "../forms";
import { ApiError, request, type Identity, type StarterPace } from "../types";

type Settings = { display_name: string; bio: string; pace: StarterPace; reuse_pace: boolean; currency: Currency; timezone: string | null };

export function TravelSettings() {
  const router = useRouter();
  const [identity, setIdentity] = useState<Identity>();
  const [settings, setSettings] = useState<Settings>();
  const [failure, setFailure] = useState("");
  const [status, setStatus] = useState("");
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");

  useEffect(() => {
    let current = true;
    Promise.all([request<Identity>("/auth/me"), request<Settings>("/settings")]).then(([account, preferences]) => {
      if (current) { setIdentity(account); setSettings(preferences); }
    }, cause => {
      if (current) {
        setSignIn(cause instanceof ApiError && cause.status === 401);
        setFailure(cause instanceof Error ? cause.message : "Could not load settings.");
      }
    });
    return () => { current = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = { ...Object.fromEntries(form), reuse_pace: form.has("reuse_pace") };
    setBusy(true);
    setStatus("");
    setFailure("");
    try {
      await request<Settings>("/settings", "PUT", values);
      setStatus("Settings saved.");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Could not save settings.");
    } finally { setBusy(false); }
  }

  async function downloadData(archive = false) {
    setBusy(true);
    setFailure("");
    setStatus("");
    try {
      const payload = archive ? await request<unknown>("/account/export") : await Promise.all([
        request<Identity>("/auth/me"), request<Settings>("/settings"), request<string[]>("/catalog/saved"),
      ]).then(([account, preferences, savedPlaces]) => ({ email: account.email, preferences, saved_places: savedPlaces }));
      const data = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = archive ? "tripweave-account-archive.json" : "tripweave-profile.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(archive ? "Trip archive exported." : "Profile exported.");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Could not export your data.");
    } finally { setBusy(false); }
  }

  async function deleteAccount() {
    setBusy(true);
    setFailure("");
    try {
      await request("/account/delete", "POST", { password });
      await endSession();
      router.replace("/");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Could not delete the account.");
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setFailure("");
    try {
      await endSession();
      router.replace("/sign-in");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Could not sign out.");
      setBusy(false);
    }
  }

  if (signIn) return <div className="atlas-panel"><p>Sign in to manage your account.</p>
    <Link href="/sign-in?next=%2Fsettings" className="button primary">Sign in</Link></div>;
  if (!settings) return failure ? <p role="alert" className="message error">{failure}</p> : <AtlasLoading>Loading settings…</AtlasLoading>;

  return <form className="atlas-form" onSubmit={save}>
    <nav className="settings-index" aria-label="Account sections"><a href="#profile-heading">Profile</a><a href="#preferences-heading">Travel preferences</a><a href="#settings-privacy">Privacy &amp; data</a></nav>
    <div className="settings-grid">
      <section className="atlas-panel" aria-labelledby="profile-heading">
        <h2 id="profile-heading">Personal information</h2>
        <div className="profile-fields">
          <span className="profile-avatar" aria-hidden="true"><UserRound size={30} /></span>
          <div className="atlas-form">
            <label>Display name<input name="display_name" autoComplete="name" maxLength={80} defaultValue={settings.display_name} /></label>
            <label>Bio<textarea name="bio" rows={3} maxLength={160} defaultValue={settings.bio} /></label>
            <div className="atlas-account-email"><strong>Account email</strong><p>{identity?.email ?? "Guest account"}</p></div>
          </div>
        </div>
        {identity?.email ? <div className="journey-actions">
          <Link href="/account">Reset password</Link>
          <button className="button secondary" type="button" disabled={busy} onClick={() => void signOut()}>Sign out</button>
        </div> : <Link href="/studio?auth=sign-up&next=%2Fsettings">Add an email and password</Link>}
      </section>
      <section className="atlas-panel" aria-labelledby="preferences-heading">
        <h2 id="preferences-heading">Travel preferences</h2>
        <div className="atlas-form">
          <label>Preferred travel pace<select name="pace" defaultValue={settings.pace}>
            <option value="relaxed">Relaxed</option><option value="balanced">Balanced</option><option value="active">Active</option>
          </select></label>
          <label className="settings-consent"><input name="reuse_pace" type="checkbox" defaultChecked={settings.reuse_pace} />
            Use my saved pace in new planning briefs</label>
          <div className="atlas-fields">
            <label>Default currency<select name="currency" defaultValue={settings.currency}>
              {currencies.map(currency => <option key={currency}>{currency}</option>)}
            </select></label>
            <label>Default time zone<input name="timezone" defaultValue={settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} required maxLength={80}
              placeholder="Europe/Lisbon" aria-describedby="timezone-hint" list="time-zone-options" autoComplete="off" /></label>
          </div>
          <TimeZoneOptions />
          <small id="timezone-hint">Start typing a city, such as Lisbon, and pick it from the list.</small>
        </div>
      </section>
    </div>
    <section className="atlas-panel" aria-labelledby="settings-privacy">
      <h2 id="settings-privacy">Privacy &amp; data</h2>
      <p className="atlas-muted">Download your profile, or include your owned trips, commitments, budgets and private planning requests in a JSON archive.</p>
      <div className="journey-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={() => void downloadData()}>Download profile</button>
        <button type="button" className="button secondary" disabled={busy} onClick={() => void downloadData(true)}>Download trip archive</button>
      </div>
    </section>
    <section className="atlas-panel" aria-labelledby="settings-delete">
      <h2 id="settings-delete">Delete account</h2>
      <p className="atlas-muted">This deletes your trips, drafts and saved places for good, and the people you shared trips with lose access. Download your archive first if you want a copy.</p>
      <details>
        <summary>Delete my account</summary>
        {identity?.email && <label>Confirm your password<input type="password" autoComplete="current-password" value={password}
          onChange={event => setPassword(event.target.value)} /></label>}
        <button type="button" className="button secondary danger" disabled={busy || (Boolean(identity?.email) && !password)}
          onClick={() => void deleteAccount()}>Delete everything</button>
      </details>
    </section>
    <div className="atlas-form-actions">
      <button className="button primary" disabled={busy}>Save changes</button>
      {status && <p role="status">{status}</p>}
    </div>
    {failure && <p role="alert" className="message error">{failure}</p>}
  </form>;
}
