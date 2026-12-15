"use client";

import Image from "next/image";
import { atlasCity } from "./atlas-shell";
import { Copy, Link2, UserRoundPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, request, type Trip } from "./types";

type Role = "editor" | "viewer";
type Member = { id: string; email: string | null; role: "owner" | Role };
type Invitation = { id: string; role: Role; expires_at: string };
type Published = { published_at: string };
type Access = { members: Member[]; invitations: Invitation[]; share: Published | null; revision: number };

function dateText(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}

function LinkField({ label, url }: { label: string; url: string }) {
  const [message, setMessage] = useState("");
  const field = useRef<HTMLInputElement>(null);

  return <div className="created-link">
    <label>{label}<input ref={field} value={url} readOnly onFocus={event => event.target.select()} /></label>
    <div className="access-actions">
      <button className="button secondary" type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setMessage("Link copied."); }
        catch { field.current?.focus(); setMessage("Copy the selected link."); }
      }}><Copy size={15} /> Copy link</button>
      <a href={url} className="button quiet" target="_blank" rel="noreferrer">Open link</a>
      <span role="status">{message}</span>
    </div>
  </div>;
}

export function CollaborationPanel({ trip, busy, onBusy, refreshTrip, showCover = false, draft = false, refreshDraft, headingLevel = 3 }: {
  trip: Pick<Trip, "id" | "name" | "destinations" | "revision">; showCover?: boolean; busy: boolean;
  /** 2 on a page under its h1; 3 inside a dialog under its h2. */
  headingLevel?: 2 | 3;
  onBusy: (value: boolean) => void; refreshTrip?: (value: Trip) => void; draft?: boolean; refreshDraft?: () => Promise<void>;
}) {
  const Heading = `h${headingLevel}` as const;
  const [access, setAccess] = useState<Access | null>(null);
  const [role, setRole] = useState<Role>("viewer");
  const [invitation, setInvitation] = useState<{ id: string; url: string }>();
  const [shareUrl, setShareUrl] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const city = atlasCity(trip.destinations);
  const root = "/trips/" + trip.id;

  async function load() {
    setAccess(await request<Access>(root + "/collaboration"));
  }

  async function refresh() {
    if (refreshDraft) await refreshDraft();
    else if (refreshTrip) refreshTrip(await request<Trip>(root));
  }

  useEffect(() => {
    let live = true;
    request<Access>(root + "/collaboration").then(
      result => { if (live) setAccess(result); },
      cause => { if (live) setError(cause instanceof Error ? cause.message : "Could not load access settings."); },
    );
    return () => { live = false; };
  }, [root]);

  async function perform(operation: () => Promise<void>) {
    if (busy) return;
    onBusy(true);
    setError("");
    setNotice("");
    try { await operation(); }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update access settings.");
      if (cause instanceof ApiError && cause.status === 409) {
        try { await load(); await refresh(); }
        catch { /* Keep the original conflict visible. */ }
      }
    } finally { onBusy(false); }
  }

  function updateMember(member: Member, next?: Role) {
    if (!access || member.role === next) return;
    void perform(async () => {
      const changed = await request<Access>(root + "/members/" + member.id, next ? "PUT" : "DELETE",
        { revision: access.revision, ...(next ? { role: next } : {}) });
      setAccess(changed);
      setNotice(next ? "Role updated." : "Member removed.");
      await refresh();
    });
  }

  return <div className="access-panel">
    {error && <p className="message error" role="alert">{error}</p>}
    <p role="status" className="access-notice">{notice}</p>
    {!access ? error ? <button type="button" className="button secondary" disabled={busy}
      onClick={() => void perform(load)}>Retry</button> : <p className="form-description">Loading access settings…</p> : <>
      <section aria-labelledby="members-title">
        <Heading id="members-title">Trip members</Heading>
        <ul className="access-list">{access.members.map(member => <li key={member.id}>
          <span>{member.email ?? "Guest account"}</span>
          {member.role === "owner" ? <small>Owner</small> : <>
            <select aria-label={`Role for ${member.email ?? "guest account"}`} value={member.role} disabled={busy}
              onChange={event => updateMember(member, event.target.value as Role)}>
              <option value="viewer">Viewer</option><option value="editor">Editor</option>
            </select>
            <button className="button quiet" type="button" disabled={busy}
              aria-label={`Make ${member.email ?? "guest account"} the owner`} onClick={() => {
                if (!window.confirm(`Make ${member.email ?? "this member"} the owner? You will become an editor.`)) return;
                void perform(async () => {
                  setAccess(await request<Access>(root + "/owner", "POST", { member_id: member.id, revision: access.revision }));
                  setNotice("Ownership handed over.");
                  await refresh();
                });
              }}>Make owner</button>
            <button className="button quiet danger" type="button" disabled={busy}
              aria-label={`Remove ${member.email ?? "guest account"}`} onClick={() => updateMember(member)}>Remove</button>
          </>}
        </li>)}</ul>
      </section>

      <section aria-labelledby="invites-title">
        <Heading id="invites-title">Invite someone</Heading>
        <p>Viewer links grant read access to the private trip. Editors can update the itinerary. Each link works once and expires in seven days.</p>
        <div className="access-actions">
          <label>Invite role<select value={role} onChange={event => setRole(event.target.value as Role)}>
            <option value="viewer">Viewer</option><option value="editor">Editor</option>
          </select></label>
          <button type="button" className="button secondary" disabled={busy} onClick={() => void perform(async () => {
            const result = await request<Invitation & { token: string }>(root + "/invitations", "POST", { role });
            setInvitation({ id: result.id, url: window.location.origin + "/join#" + result.token });
            await load();
          })}><UserRoundPlus size={16} /> Create invitation</button>
        </div>
        {invitation && <LinkField key={invitation.id} label="Invitation link" url={invitation.url} />}
        {!!access.invitations.length && <ul className="access-list">{access.invitations.map(invite => <li key={invite.id}>
          <span>{invite.role === "editor" ? "Editor" : "Viewer"} · Expires {dateText(invite.expires_at)}</span>
          <button type="button" className="button quiet danger" disabled={busy}
            onClick={() => void perform(async () => {
              await request(root + "/invitations/" + invite.id, "DELETE");
              if (invitation?.id === invite.id) setInvitation(undefined);
              setNotice("Invitation revoked.");
              await load();
            })}>Revoke invitation</button>
        </li>)}</ul>}
      </section>

      {!draft && <section aria-labelledby="share-title">
        <Heading id="share-title">Share a read-only itinerary</Heading>
        {showCover && <div className="share-cover">{city && <Image src={city === "lisbon" ? "/lisbon.webp" : "/chengdu.jpg"} alt="" width={520} height={120} />}<div><strong>{trip.name}</strong><small>{trip.destinations.join(" · ")}</small></div></div>}
        <p>Anyone with the link can see the trip name, destinations, and scheduled stops. The snapshot stays as published and excludes private notes and planning history.</p>
        {access.share && <p>Published {dateText(access.share.published_at)}. Publishing again replaces the current link.</p>}
        <div className="access-actions">
          <button type="button" className="button primary" disabled={busy} onClick={() => void perform(async () => {
            const published = await request<Published & { token: string }>(root + "/share", "POST", { revision: trip.revision });
            setShareUrl(window.location.origin + "/shared#" + published.token);
            setNotice("Itinerary snapshot published.");
            await load();
          })}><Link2 size={16} /> {access.share ? "Replace shared link" : "Publish shared link"}</button>
          {access.share && <button className="button quiet danger" type="button" disabled={busy}
            onClick={() => void perform(async () => {
              await request(root + "/share", "DELETE");
              setShareUrl("");
              setNotice("Shared link revoked.");
              await load();
            })}>Revoke shared link</button>}
        </div>
        {shareUrl && <LinkField key={shareUrl} label="Read-only itinerary link" url={shareUrl} />}
      </section>}
    </>}
  </div>;
}
