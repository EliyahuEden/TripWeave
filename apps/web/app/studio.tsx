"use client";

import { endSession } from "./private-session";

import {
  ArrowDownUp, ArrowRight, BedDouble, CalendarDays, CalendarPlus, Check, ChevronRight, CircleHelp, Clock3,
  Copy, History, Lightbulb, ListPlus, LockKeyhole, LogOut, MapPin, Pencil, Plus,
  Redo2, Route, Share2, Ticket, Undo2, UserRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AtlasLoading } from "./atlas-feedback";
import { atlasCity } from "./atlas-shell";
import { StudioMenu } from "./studio-menu";
import { SampleDates } from "./sample-dates";
import { PhotoCredit } from "./public-shell";
import { sampleHref, studioHref, studioTarget, tripReturn } from "./journey-routes";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { ActivityForm, Dialog, TripForm, type NewActivity } from "./forms";
import { DraftPlanner } from "./draft-planner";
import { StudioLayout, type StudioView } from "./studio-layout";
import { StudioMap, type DayTravelLeg } from "./studio-map";
import { StudioDiscovery } from "./studio-discovery";
import { PlaceFinder, type MapSuggestion } from "./place-finder";
import { dayLong } from "./planning-review";
import { supportsStarter } from "./trip-alternatives";
import { StarterWorkspace } from "./starter-workspace";
import { PlanningWorkspace } from "./planning-workspace";
import { ItineraryChat } from "./itinerary-chat";
import { matchesPlaceCard, TripAssistant, type PlaceCard, type ProposedDay, type StopContext } from "./trip-assistant";
import { DaylightLine } from "./daylight";
import { CopyDay } from "./copy-tools";
import { StudioBookings, StudioOverview } from "./studio-overview";
import { StudioStop, type StopActions } from "./studio-stop";
import { ProposalReview, ScheduleCheck } from "./studio-schedule";
import { studioRequests } from "./studio-boot";
import { DayWeatherLine, RainSwap } from "./studio-day-conditions";
import { AuthForm } from "./studio-forms";
import { dialogTitle, TripPanel, type StudioModal } from "./studio-dialogs";
import { dayColor } from "./planner-theme";
import { ApiError, costLevel, dateLabel, dateRange, placePriceLevels, request, timezoneForDay, tripDays, drySwap, type Activity, type Daylight, type DayWeather, type ActivityDetails,
  type Category, type Commitment, type DayCheck, type Feasibility, type Identity, type JourneyDraft, type DayRoutes, type PlanningEvidence, type SamplePlace, type ScheduleProposal, type Trip, type TripInput, type TripSummary } from "./types";

type Modal = StudioModal | null;
const ROUTES_DAILY_LIMIT_DETAIL = "Live travel times are paused until tomorrow (daily limit reached).";
export default function Studio() {
  const router = useRouter();
  const [studioView, setStudioView] = useState<StudioView>("all");
  const [panelTab, setPanelTab] = useState<"itinerary" | "ideas" | "bookings">("itinerary");
  const [showOverview, setShowOverview] = useState(false);
  const [savedCatalog, setSavedCatalog] = useState<string[]>([]);
  const [suggestion, setSuggestion] = useState<MapSuggestion>();
  const [discovery, setDiscovery] = useState<{ city: string; category: Category; sequence: number }>();
  const [references, setReferences] = useState<{ city: string; places: MapSuggestion[] }>();
  const [jump, setJump] = useState<{ messageId: string; date: string; stopId: string }>();
  const [proposed, setProposed] = useState<ProposedDay[]>([]);
  const [dayEvidence, setDayEvidence] = useState<{ key: string; values: PlanningEvidence }>();
  const [weather, setWeather] = useState<{ key: string; days: DayWeather[] }>();
  const [daylight, setDaylight] = useState<{ key: string; days: Daylight[] }>();
  const [dayRoutes, setDayRoutes] = useState<{ key: string; values: DayRoutes | "daily-limit" }>();
  const [dayChecks, setDayChecks] = useState<{ key: string; values: DayCheck[] }>();
  const [fixedItems, setFixedItems] = useState<{ key: string; items: Commitment[] }>();
  const [unavailable, setUnavailable] = useState<"sign-in" | "access" | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [journeyDraft, setJourneyDraft] = useState<JourneyDraft | null>(null);
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [catalog, setCatalog] = useState<SamplePlace[]>([]);
  const [day, setDay] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [briefStart, setBriefStart] = useState(false);
  const [importStart, setImportStart] = useState(false);
  const [defaultZone, setDefaultZone] = useState<string>();
  const [creationDraft, setCreationDraft] = useState<TripInput>();
  const [signInRequired, setSignInRequired] = useState(false);
  const [presetPlace, setPresetPlace] = useState<string>();
  const [editing, setEditing] = useState<Activity | undefined>();
  const [loading, setLoading] = useState(true);
  const [verificationPending, setVerificationPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [expired, setExpired] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const interrupted = useRef<(() => void) | null>(null); // the edit a lapsed session stopped, run again after sign-in
  const dragId = useRef<string | null>(null);
  const [dropDate, setDropDate] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [aiReady, setAiReady] = useState(false);
  const [aiOff, setAiOff] = useState(false);
  // "Plan with AI" on the Plan page opens the studio with ?ai=plan: the assistant then plans every day.
  // Read after mount: on a client-side navigation from the Plan page the first render still sees the old address.
  const [autoPlan, setAutoPlan] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("ai") === "plan") setAutoPlan(true);
  }, []);
  const clearAutoPlan = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("ai");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    if (window.matchMedia("(max-width: 1179px)").matches) setStudioView("assistant");
  }, []);
  const [history, setHistory] = useState<{ revision: number; past: number[]; future: number[] }>();
  const [feasibility, setFeasibility] = useState<Feasibility | null>(null);
  const [proposal, setProposal] = useState<ScheduleProposal | null>(null);
  const [inlineComparison, setInlineComparison] = useState(false);
  const [timelinePreview, setTimelinePreview] = useState<ScheduleProposal | null>(null);
  const [showEvidence, setShowEvidence] = useState(false);
  const [planningError, setPlanningError] = useState("");
  const picker = useRef<HTMLDetailsElement>(null);
  const tripKey = trip && !trip.id.startsWith("sample") ? trip.id + "/" + trip.revision : "";
  const evidenceKey = tripKey && day ? tripKey + "/" + day : "";

  useEffect(() => {
    if (!identity) return;
    let live = true;
    request<string[]>("/catalog/saved").then(values => { if (live) setSavedCatalog(values); }, () => {});
    return () => { live = false; };
  }, [identity]);

  useEffect(() => {
    if (!tripKey || !trip) return;
    let live = true;
    request<{ items: Commitment[] }>("/trips/" + trip.id + "/commitments").then(value => {
      if (live) setFixedItems({ key: tripKey, items: value.items });
    }, () => {});
    return () => { live = false; };
  }, [tripKey, trip?.id]); // Refresh only when the trip or its saved revision changes.

  useEffect(() => {
    if (!evidenceKey || !trip) return;
    let live = true;
    request<PlanningEvidence>("/trips/" + trip.id + "/evidence/" + day).then(values => {
      if (live) setDayEvidence({ key: evidenceKey, values });
    }, () => {});
    return () => { live = false; };
  }, [evidenceKey, trip?.id, day]);

  // MET's forecast for the days it covers, the same one the AI plans with. Fetched per trip and dates, not per edit;
  // the sample trips are not saved, so they have none.
  const weatherKey = trip && !trip.id.startsWith("sample") ? `${trip.id}/${trip.start_date}/${trip.end_date}` : "";
  useEffect(() => {
    if (!weatherKey) return;
    let live = true;
    request<DayWeather[]>(`/trips/${weatherKey.split("/")[0]}/weather`).then(days => { if (live) setWeather({ key: weatherKey, days }); }, () => {});
    request<Daylight[]>(`/trips/${weatherKey.split("/")[0]}/daylight`).then(days => { if (live) setDaylight({ key: weatherKey, days }); }, () => {});
    return () => { live = false; };
  }, [weatherKey]);

  // Real walking, transit or driving times for each leg of the shown day, when the server has Google routing.
  useEffect(() => {
    if (!evidenceKey || !trip) return;
    let live = true;
    request<DayRoutes>("/trips/" + trip.id + "/day-routes?day=" + day).then(values => {
      if (live) setDayRoutes({ key: evidenceKey, values });
    }, (error: unknown) => {
      if (!live) return;
      const dailyLimit = error instanceof ApiError && error.status === 503 && error.message === ROUTES_DAILY_LIMIT_DETAIL;
      setDayRoutes(dailyLimit ? { key: evidenceKey, values: "daily-limit" } : undefined);
    });
    return () => { live = false; };
  }, [evidenceKey, trip?.id, day]);

  // Warnings are worked out from the saved stops, so they follow every edit and cost nothing to read.
  const checksKey = trip && !trip.sample ? `${trip.id}/${trip.revision}` : "";
  useEffect(() => {
    if (!checksKey) return;
    let live = true;
    request<DayCheck[]>(`/trips/${checksKey.split("/")[0]}/day-checks`).then(values => { if (live) setDayChecks({ key: checksKey, values }); }, () => {});
    return () => { live = false; };
  }, [checksKey]);
  const warnings = dayChecks?.key === checksKey ? dayChecks.values : [];

  const activeTrip = useRef<Pick<Trip, "id" | "revision"> | null>(null);
  const choose = useCallback((value: Trip, url?: URL, keepAddress = false) => {
    const preferredDay = url?.searchParams.get("day");
    const preferredStop = url?.searchParams.get("stop");
    const day = preferredDay && tripDays(value).includes(preferredDay) ? preferredDay : value.start_date;
    const stop = value.activities.find(row => row.day === day && row.id === preferredStop)?.id ?? null;
    activeTrip.current = value;
    setTrip(value);
    setHistory(undefined);
    setJourneyDraft(null);
    setDay(day);
    setSelected(stop);
    setSuggestion(undefined);
    setShowOverview(false);
    setStudioView(["#planning-assistant", "#draft-days"].includes(window.location.hash) && window.matchMedia("(max-width: 1179px)").matches ? "assistant" : "all");
    setUnavailable(null);
    setShowEvidence(false);
    setPlanningError("");
    setFeasibility(null);
    setProposal(null);
    setTimelinePreview(null);
    if (!keepAddress) {
      const anchor = url?.hash && ["#planning-assistant", "#schedule-check-title", "#draft-days"].includes(url.hash) ? url.hash : "";
      window.history.replaceState(null, "", studioHref(value.id, preferredDay ? day : undefined, stop) + anchor);
    }
  }, []);

  const boot = useCallback(async () => {
    setLoading(true);
    setError("");
    setUnavailable(null);
    try {
      const address = new URL(window.location.href);
      const target = studioTarget(address);
      // The first boot reuses the requests sent while the page was starting; later boots ask again.
      const sent = studioRequests(address);
      const { listing, settings, ownTrip } = sent;
      const [me, places] = await Promise.all([sent.me, sent.places]);
      if ("error" in me && !(me.error instanceof ApiError && me.error.status === 401)) throw me.error;
      if ("error" in places) throw places.error;
      const profile = "value" in me ? me.value : null;
      const examples = places.value;
      setIdentity(profile);
      setCatalog(examples);
      const [listed, configured] = await Promise.all([listing, settings]);
      if (profile && "error" in listed) throw listed.error;
      const list = profile && "value" in listed ? listed.value ?? [] : [];
      const preferences = profile && "value" in configured ? configured.value : undefined;
      setDefaultZone(preferences?.timezone ?? undefined);
      setTrips([...list]);
      if (target && target !== "sample" && target !== "sample-lisbon") {
        if (!profile) {
          setTrip(null);
          setUnavailable("sign-in");
          return;
        }
        try {
          const loaded = await ownTrip!;
          if ("error" in loaded) throw loaded.error;
          const value = loaded.value;
          setBriefStart(address.hash === "#draft-days");
          choose(value, address);
          const place = address.searchParams.get("place");
          if (place && !value.archived && value.role !== "viewer" && examples.some(entry => entry.id === place)) {
            setPresetPlace(place);
            setModal("activity");
          }
        } catch (cause) {
          if (cause instanceof ApiError && cause.status === 409) {
            setJourneyDraft(await request<JourneyDraft>("/trips/" + target + "/draft"));
            setTrip(null);
            return;
          }
          if (!(cause instanceof ApiError) || ![401, 403, 404].includes(cause.status)) throw cause;
          setTrip(null);
          setUnavailable(cause.status === 401 ? "sign-in" : "access");
        }
        return;
      }
      const start = address.searchParams.get("start");
      const brief = start === "brief";
      const importing = start === "import";
      const manual = start === "manual" || brief || importing;
      setBriefStart(brief);
      setImportStart(importing);
      const authMode = address.searchParams.get("auth");
      const auth = authMode === "sign-in" || authMode === "sign-up";
      const next = tripReturn(address.searchParams.get("next"));
      if (auth && next && profile?.email) {
        router.replace(next);
        return;
      }
      const entry = !target && !manual && !auth ? list.find(item => !item.archived) : undefined;
      const sample = !entry && sent.sample ? await sent.sample : undefined;
      if (sample && "error" in sample) throw sample.error;
      choose(sample ? sample.value : await request<Trip>(entry ? "/trips/" + entry.id : target === "sample-lisbon" ? "/sample/lisbon" : "/sample"),
             address, manual || auth);
      if (manual) setModal("create");
      if (auth && !profile?.email) setModal(authMode === "sign-up" || profile ? "sign-up" : "sign-in");
    } catch (cause) {
      setTrip(null);
      setError(cause instanceof Error ? cause.message : "Unable to load the studio.");
    } finally {
      setLoading(false);
    }
  }, [choose, router]);

  useEffect(() => { void boot(); }, [boot]);

  useEffect(() => {
    if (loading || !trip) return;
    const anchor = window.location.hash.slice(1);
    if (["schedule-check-title", "planning-assistant", "draft-days"].includes(anchor)) {
      window.requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView());
    }
  }, [loading, trip?.id]);

  async function run(operation: () => Promise<void>, refresh?: boolean, reportError: (message: string) => void = setError) {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setPlanningError("");
    try {
      await operation();
      return true;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401 && identity && modal !== "sign-in" && modal !== "sign-up") {
        interrupted.current = () => void run(operation, refresh, reportError);
        setExpired(true);
        setSignInRequired(true);
        open("sign-in");
        return false;
      }
      reportError(cause instanceof Error ? cause.message : "Unable to save. Try again.");
      if (refresh && trip && cause instanceof ApiError && cause.status === 409) {
        try { sync(await request<Trip>("/trips/" + trip.id)); }
        catch { /* Preserve the original actionable error. */ }
      }
      return false;
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  const sync = useCallback((value: Trip) => {
    const active = activeTrip.current;
    if (active && (active.id !== value.id || active.revision > value.revision)) return false;
    activeTrip.current = value;
    setTrip(value);
    setFeasibility(null);
    setProposal(null);
    setTimelinePreview(null);
    setTrips(current => current.some(entry => entry.id === value.id) ?
      current.map(entry => entry.id === value.id ? value : entry) : [value, ...current]);
    setDay(current => current >= value.start_date && current <= value.end_date ? current : value.start_date);
    return true;
  }, []);

  const liveTripId = trip?.id;
  const liveRevision = trip?.revision;
  const liveRole = trip?.role;
  useEffect(() => {
    if (!liveTripId || liveTripId.startsWith("sample") || modal || busy) return;
    let active = true;
    let checking = false;
    async function checkRevision() {
      if (document.visibilityState !== "visible" || document.activeElement?.closest("form") || checking) return;
      checking = true;
      const root = "/trips/" + liveTripId;
      try {
        const state = await request<{ revision: number; role: Trip["role"] }>(root + "/state");
        if (active && (state.revision !== liveRevision || state.role !== liveRole)) {
          const updated = await request<Trip>(root);
          if (active) { sync(updated); setNotice("Trip updated"); }
        }
      } catch (cause) {
        if (active && cause instanceof ApiError && cause.status === 401) setExpired(true);
        if (active && cause instanceof ApiError && cause.status === 404) {
          setTrips(rows => rows.filter(row => row.id !== liveTripId));
          setTrip(null);
          setUnavailable("access");
        }
      } finally { checking = false; }
    }
    const timer = window.setInterval(checkRevision, 15000);
    window.addEventListener("focus", checkRevision);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", checkRevision);
    };
  }, [busy, liveRevision, liveRole, liveTripId, modal, sync]);

  function open(next: Modal, activity?: Activity) {
    setError("");
    setEditing(activity);
    setPresetPlace(undefined);
    setVerificationPending(false);
    setModal(next);
  }

  async function ensureIdentity() {
    if (identity) return true;
    try {
      setIdentity(await request<Identity>("/auth/guest", "POST"));
      return true;
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.status !== 401) throw cause;
      setSignInRequired(true);
      open("sign-in");
      return false;
    }
  }

  function switchTrip(id: string) {
    if (picker.current) picker.current.open = false;
    void run(async () => choose(await request<Trip>(id === "sample-lisbon" ? "/sample/lisbon" : id === "sample" ? "/sample" : "/trips/" + id)));
  }

  function saveTrip(data: TripInput) {
    const update = modal === "trip" && trip;
    void run(async () => {
      if (!update) setCreationDraft(data);
      if (!await ensureIdentity()) return;
      const value = await request<Trip>(update ? "/trips/" + trip.id : "/trips", update ? "PUT" : "POST",
        update ? { ...data, revision: trip.revision } : data);
      if (!update) {
        choose(value);
        setCreationDraft(undefined);
      }
      sync(value);
      setModal(!update && importStart ? "import" : null);
      setImportStart(false);
      setNotice("Trip saved");
      if (!update && briefStart) {
        window.requestAnimationFrame(() => document.getElementById("starter-heading")?.focus());
      }
    }, Boolean(update));
  }

  function copySample() {
    void run(async () => {
      if (!await ensureIdentity()) return;
      const value = await request<Trip>(trip?.id === "sample-lisbon" ? "/trips/sample/lisbon" : "/trips/sample", "POST");
      choose(value);
      sync(value);
      setNotice("Sample trip copied");
    });
  }

  function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const result = await request<Identity>(modal === "sign-up" ? "/auth/signup" : "/auth/login", "POST",
        { email: data.get("email"), password: data.get("password") });
      if (result.verification_required) { setVerificationPending(true); return; }
      setIdentity(result);
      setSignInRequired(false);
      setExpired(false);
      setModal(null);
      if (interrupted.current) return; // stay on this trip; the stopped edit runs next
      const address = new URL(window.location.href);
      const next = tripReturn(address.searchParams.get("next"));
      if (next) {
        router.replace(next);
        return;
      }
      if (address.searchParams.has("auth")) window.history.replaceState(null, "", "/studio");
      await boot();
      if (creationDraft) setModal("create");
    }).then(signedIn => {
      if (!signedIn) return;
      const again = interrupted.current;
      interrupted.current = null;
      again?.();
    });
  }

  function selectStop(id: string | null, date = day) {
    setSuggestion(undefined);
    setDay(date);
    setSelected(id);
    if (trip) window.history.replaceState(null, "", studioHref(trip.id, date, id));
  }

  /** Sends a request to the AI assistant panel and brings it into view on narrow screens. */
  function askAssistant(text: string, context?: StopContext) {
    if (studioView !== "all" || window.matchMedia("(max-width: 1179px)").matches) setStudioView("assistant");
    window.dispatchEvent(new CustomEvent("tripweave:ask", { detail: context ? { text, context } : text }));
  }

  function selectDay(date: string) {
    setShowOverview(false);
    selectStop(null, date);
  }

  /** Lets the studio's Undo step back over a save that changed `trip` into `value`. */
  function remember(value: Trip) {
    if (!trip) return;
    const before = trip.revision;
    setHistory(previous => ({ revision: value.revision, past: [...(previous?.revision === before ? previous.past.slice(-19) : []), before], future: [] }));
  }

  function updateActivity(method: string, suffix: string, data: object, message: string, after?: (value: Trip) => void) {
    if (!trip) return Promise.resolve(false);
    return run(async () => {
      const value = await request<Trip>("/trips/" + trip.id + "/activities" + suffix, method, { ...data, revision: trip.revision });
      sync(value);
      remember(value);
      setModal(null);
      setNotice(message);
      after?.(value);
    }, true);
  }

  function restoreEdit(direction: "past" | "future") {
    if (!trip || history?.revision !== trip.revision) return;
    const revision = history[direction].at(-1);
    if (!revision) return;
    void run(async () => {
      const saved = await request<Trip>(`/trips/${trip.id}/versions/${revision}/restore`, "POST", { revision: trip.revision });
      sync(saved);
      const opposite = direction === "past" ? "future" : "past";
      setHistory({ ...history, revision: saved.revision, [direction]: history[direction].slice(0, -1), [opposite]: [...history[opposite], trip.revision] });
      setNotice(direction === "past" ? "Edit undone" : "Edit restored");
    }, true);
  }

  /** One Tab stop per stop card. Up and Down go between stops, Left and Right reach the card's directions and photo
   * credit links, and Alt with Up or Down moves the stop earlier or later in the day. */
  function stopKeys(event: KeyboardEvent<HTMLOListElement>) {
    const list = event.currentTarget;
    const item = (event.target as HTMLElement).closest<HTMLLIElement>("li[data-stop]");
    if (!item || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    if ((event.target as HTMLElement).closest(".activity-detail")) return; // the open card's own buttons keep their keys
    const stops = [...list.querySelectorAll<HTMLLIElement>("li[data-stop]")];
    const index = stops.indexOf(item);
    const vertical = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    event.preventDefault();
    if (vertical && event.altKey) {
      const stop = activities.find(entry => entry.id === item.dataset.stop);
      const target = index + vertical;
      if (!stop || !canEdit || target < 0 || target >= activities.length) return;
      moveTo(stop.id, day, target);
      // The list re-renders in its new order; keep the focus on the stop that moved.
      window.setTimeout(() => list.querySelector<HTMLElement>(`li[data-stop="${stop.id}"] .activity-select`)?.focus(), 400);
      return;
    }
    if (vertical) {
      stops[index + vertical]?.querySelector<HTMLElement>(".activity-select")?.focus();
      return;
    }
    const parts = [item.querySelector<HTMLElement>(".activity-select"), ...item.querySelectorAll<HTMLElement>("[data-card-link]")]
      .filter((node): node is HTMLElement => Boolean(node));
    const at = parts.indexOf(document.activeElement as HTMLElement);
    parts[(at + (event.key === "ArrowRight" ? 1 : -1) + parts.length) % parts.length]?.focus();
  }

  const stopActions: StopActions = {
    select: id => selectStop(id), clear: () => setSelected(null), edit: activity => open("activity", activity),
    update: updateActivity, moveTo: (id, date, position) => moveTo(id, date, position), ask: askAssistant,
    drop: (event, date, position) => drop(event, date, position), dragEnd: () => setDropDate(""),
  };

  function moveTo(id: string, date: string, position: number) {
    updateActivity("POST", "/" + id + "/move", { day: date, position }, "Activity moved", () => {
      selectStop(id, date);
    });
  }

  function drop(event: DragEvent, date: string, position: number) {
    event.preventDefault();
    setDropDate("");
    const id = dragId.current;
    dragId.current = null;
    const activity = trip?.activities.find(item => item.id === id);
    if (activity && (activity.day !== date || activity.position !== position) &&
      (!activity.locked || activity.day === date)) moveTo(activity.id, date, position);
  }

  const dates = trip ? tripDays(trip) : [];
  const changes = new Map(timelinePreview?.changes.map(change => [change.activity_id, change]));
  const activities = (trip?.activities ?? []).map(activity => {
    const change = changes.get(activity.id);
    return change ? { ...activity, day: change.day ?? activity.day, start_time: change.start_time, position: change.position } : activity;
  }).filter(activity => activity.day === day).sort((a, b) => a.position - b.position);

  function previewOnTrip(value: ScheduleProposal) {
    setTimelinePreview(value);
    const first = trip?.activities.find(activity => activity.id === value.changes[0]?.activity_id);
    const movedDay = value.changes.find(change => change.day)?.day;
    if (movedDay || first) setDay(movedDay ?? first!.day);
    setSelected(null);
    setShowOverview(false);
    setStudioView("all");
    window.requestAnimationFrame(() => document.getElementById("trip-preview")?.focus());
  }
  const stage = trip?.stages.find(item => day >= item.start_date && day <= item.end_date);
  const focused = activities.find(activity => activity.id === selected);
  const editable = Boolean(trip && trip.role !== "viewer" && !trip.archived);
  const preview = trip?.id === "sample" || trip?.id === "sample-lisbon";
  const photoCity = trip ? atlasCity(trip.destinations) : null;
  const catalogCity = stage ? atlasCity([stage.destination]) : photoCity;
  const cityCatalog = catalogCity ? catalog.filter(place => place.id.startsWith("lisbon-") === (catalogCity === "lisbon")) : [];
  const facts = !timelinePreview && dayEvidence?.key === evidenceKey ? dayEvidence.values : undefined;
  const currentRoutes = !timelinePreview && dayRoutes?.key === evidenceKey ? dayRoutes?.values : undefined;
  const routed = currentRoutes !== "daily-limit" && currentRoutes?.available ? currentRoutes : undefined;
  const legs: DayTravelLeg[] = activities.slice(1).map((to, index) => {
    const from = activities[index];
    return { from, to, estimate: facts?.transit.find(item => item.from_id === from.id && item.to_id === to.id),
      routed: routed?.legs.find(leg => leg.from_id === from.id && leg.to_id === to.id) };
  });
  const commitments = fixedItems?.key === tripKey ? fixedItems.items.filter(item => item.active_days.includes(day)) : [];
  const mapSelected = suggestion ? "preview-" + suggestion.id : focused?.id ?? null;
  const timelineEditable = editable && !timelinePreview;
  const canEdit = timelineEditable && !busy;
  const starterAvailable = trip && !preview && supportsStarter(trip);
  const discoveryCity = stage?.destination ?? trip?.destinations[0] ?? "";
  const nearby = references?.city === discoveryCity ? references.places : undefined;

  function compareDayRoute(inTimeline: boolean) {
    if (!trip) return;
    setInlineComparison(inTimeline);
    setPlanningError("");
    void run(async () => {
      setProposal(null);
      setProposal(await request<ScheduleProposal>("/trips/" + trip.id + "/schedule-proposals", "POST",
        { revision: trip.revision, route_day: day }));
    }, true, setPlanningError);
  }

  const proposalReview = proposal && trip && <ProposalReview proposal={proposal} activities={trip.activities} busy={busy}
    onPreview={previewOnTrip} onDismiss={() => setProposal(null)} onApply={() => void run(async () => {
      const saved = await request<Trip>("/trips/" + trip.id + "/schedule-proposals/" + proposal.id + "/apply", "POST", { revision: proposal.revision });
      sync(saved);
      setFeasibility(proposal.result);
      setNotice(proposal.route ? "Route changes applied" : "Timing changes applied");
    }, true, setPlanningError)} />;

  function addSuggestion(place: MapSuggestion) {
    if (place.article_id || place.maps_url) {
      updateActivity("POST", "", { day, duration_minutes: place.duration_minutes, start_time: null, locked: false,
        notes: place.article_id ? `Location reference: https://en.wikipedia.org/?curid=${place.article_id}` : `Google Maps: ${place.maps_url}`,
        place: { name: place.name, category: place.category, latitude: place.latitude, longitude: place.longitude } }, "Place added", saved => {
        const added = saved.activities.filter(activity => activity.day === day).at(-1);
        setPanelTab("itinerary");
        setShowOverview(false);
        if (added) selectStop(added.id);
      });
      return;
    }
    open("activity");
    setPresetPlace(place.id);
  }

  function showSuggestion(place: MapSuggestion, target = day) {
    const visit = trip?.activities.find(item => item.day === target && item.place.name === place.name && item.place.source === (place.source ?? "sample"));
    selectStop(visit?.id ?? null, target);
    if (!visit) setSuggestion(place);
    setShowOverview(false);
    if (studioView !== "all" || window.matchMedia("(max-width: 720px)").matches) setStudioView("map");
  }

  function showAssistantPlace(card: PlaceCard, date: string) {
    const visit = trip?.activities.find(item => item.day === date && matchesPlaceCard(item, card));
    selectStop(visit?.id ?? null, date);
    setShowOverview(false);
    setPanelTab("itinerary");
    if (!visit) setSuggestion({ id: "assistant-" + (card.provider_id ?? card.ref), name: card.name,
      category: card.category ?? "Sightseeing", latitude: card.latitude, longitude: card.longitude,
      duration_minutes: card.duration_minutes ?? 60, source: card.source === "sample" ? "sample" : "manual", viewOnly: true });
    if (studioView !== "all" || window.matchMedia("(max-width: 720px)").matches) {
      setStudioView("map");
      requestAnimationFrame(() => document.getElementById("studio-map-day")?.focus());
    }
  }

  if (journeyDraft) return <DraftPlanner key={journeyDraft.id} initial={journeyDraft} onConfirmed={() => {
    setJourneyDraft(null);
    void boot();
  }} />;

  const dialog = modal && <Dialog key={modal} title={modal === "create" && importStart ? "Create a trip for imported visits" :
    modal === "create" && briefStart ? "Create a trip for a planning brief" : dialogTitle(modal, Boolean(editing))} onClose={() => {
      if (creationDraft && (modal === "sign-in" || modal === "sign-up")) {
        setSignInRequired(false);
        open("create");
        return;
      }
      setModal(null);
      setError("");
      setSignInRequired(false);
      setConfirmDelete(false);
      interrupted.current = null;
      if (modal === "create") { setCreationDraft(undefined); setImportStart(false); setBriefStart(false); }
      const address = new URL(window.location.href);
      if (trip && (address.searchParams.has("auth") || address.searchParams.has("start"))) {
        window.history.replaceState(null, "", studioHref(trip.id, day));
      }
    }} busy={busy}>
      {error && <p className="message error" role="alert">{error}</p>}
      {(modal === "create" || modal === "trip") && <>
        {modal === "create" && <p className="atlas-muted">{importStart ? "Next, preview your visits before adding them." :
          briefStart ? "Next, choose a pace and compare drafts." : "Start with dates and add your own stops."}
          {trip?.id.startsWith("sample") && " The sample behind this form stays separate."}</p>}
        <TripForm trip={modal === "trip" && trip ? trip : creationDraft ?? (briefStart ? {
          name: "Lisbon itinerary", destinations: ["Lisbon"], start_date: "", end_date: "", timezone: "Europe/Lisbon",
        } : undefined)} defaultZone={defaultZone} onSave={saveTrip}
          action={modal === "trip" ? "Save trip details" : importStart ? "Continue to import" : briefStart ? "Continue to brief" : "Create trip"} busy={busy} />
        {modal === "trip" && trip?.role === "owner" && (confirmDelete ? <div role="alert">
          <p>Delete “{trip.name}” for good? {trip.activities.length ? `Its ${trip.activities.length} stops and ` : "Its "}history go too, and people you shared it with lose access.</p>
          <button type="button" className="button secondary danger" disabled={busy} onClick={() => void run(async () => {
            await request("/trips/" + trip.id, "DELETE", { revision: trip.revision });
            router.replace("/trips");
          }, true)}>Delete forever</button>
          <button type="button" className="button quiet" disabled={busy} onClick={() => setConfirmDelete(false)}>Keep trip</button>
        </div> : <button type="button" className="button quiet danger" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete trip</button>)}
        {modal === "trip" && trip?.role === "owner" && <button type="button" className="button quiet danger" disabled={busy}
          onClick={() => void run(async () => {
            sync(await request<Trip>("/trips/" + trip.id + "/archive", "POST", { revision: trip.revision }));
            setModal(null);
            setNotice("Trip archived");
          }, true)}>Archive trip</button>}
      </>}
      {trip && modal === "dates" && <form onSubmit={event => {
        event.preventDefault();
        const start_date = String(new FormData(event.currentTarget).get("start"));
        void run(async () => {
          sync(await request<Trip>("/trips/" + trip.id + "/dates", "POST", { start_date, revision: trip.revision }));
          setHistory(undefined);
          setModal(null);
          setNotice("Dates saved");
        }, true);
      }}>
        <p className="atlas-muted">Every stop keeps its day number. The trip stays {tripDays(trip).length} days long.</p>
        <label>Start date<input type="date" name="start" required /></label>
        <button className="button primary form-submit" disabled={busy}>Use these dates</button>
      </form>}
      {trip && <TripPanel modal={modal} trip={trip} editable={editable} busy={busy} onTrip={sync} onBusy={setBusy}
        onLimits={limits => void run(async () => {
          sync(await request<Trip>("/trips/" + trip.id + "/planning-limits", "PUT", { revision: trip.revision, ...limits }));
          setModal(null);
          setNotice("Daily limits saved");
        }, true)} />}
      {modal === "activity" && <ActivityForm tripId={preview ? undefined : trip?.id} activity={editing} catalog={cityCatalog} presetPlace={presetPlace} busy={busy}
        onAdd={(value: NewActivity) => updateActivity("POST", "", { ...value, day }, "Activity added", saved => {
          if (!presetPlace) return;
          const added = saved.activities.filter(item => item.day === day).at(-1);
          if (added) selectStop(added.id);
        })}
        onEdit={(value: ActivityDetails) => updateActivity("PUT", "/" + editing?.id, value, "Activity saved")} />}
      {creationDraft && (modal === "sign-in" || modal === "sign-up") && <button className="button quiet"
        type="button" disabled={busy} onClick={() => { setSignInRequired(false); open("create"); }}>Back to trip setup</button>}
      {verificationPending && <p role="status">Check your email to verify your account and set your password.</p>}
      {!verificationPending && (modal === "sign-in" || modal === "sign-up") && <AuthForm mode={modal} busy={busy}
        signInRequired={signInRequired} guest={Boolean(identity && !identity.email)} onSubmit={submitAuth}
        onSwitch={() => open(modal === "sign-in" ? "sign-up" : "sign-in")} />}
    </Dialog>;

  const dayColors = Object.fromEntries(dates.map((date, index) => [date, dayColor(index)]));
  const accountButton = identity?.email ? <button className="tp-icon-button" type="button" aria-label="Sign out" onClick={() => void run(async () => {
    await endSession();
    await boot();
  })} disabled={busy} title={"Sign out " + identity.email}><LogOut size={17} aria-hidden="true" /></button> :
    <button className="tp-icon-button" type="button" aria-label={identity ? "Save account" : "Sign in"} title={identity ? "Save account" : "Sign in"}
      onClick={() => open(identity ? "sign-up" : "sign-in")} disabled={busy}><UserRound size={17} aria-hidden="true" /></button>;
  // On a phone the header icons only have tooltips, so the same actions are listed here with words.
  const menuAction = (key: Modal, label: string, Icon: typeof Ticket) => <button key={key} type="button" disabled={busy} onClick={event => {
    (event.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
    open(key);
  }}><Icon size={16} aria-hidden="true" /><span>{label}</span></button>;
  const menu = <StudioMenu tripId={preview ? undefined : trip?.id} canManage={trip?.role !== "viewer"}>
    {trip && !preview && <nav className="tp-menu-actions" aria-label="Trip actions">
      <p>Trip actions</p>
      {menuAction("journey", "Commitments", Ticket)}
      {editable && menuAction("import", "Import visits", ListPlus)}
      {editable && menuAction("trip", "Trip details", Pencil)}
      {editable && menuAction("history", "Trip history", History)}
      {editable && trip.role === "owner" && menuAction("access", "People & sharing", Share2)}
      {trip.activities.length > 0 && !trip.placeholder_dates && <a href={`/api/v1/trips/${trip.id}/calendar`} download
        onClick={event => (event.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open")}>
        <CalendarPlus size={16} aria-hidden="true" /><span>Add to calendar</span></a>}
    </nav>}
    {trip && !preview && trip.role !== "owner" && <nav aria-label="Membership"><button type="button" disabled={busy} onClick={() => {
      if (!window.confirm("Leave this trip? You will lose access until someone invites you again.")) return;
      void run(async () => { await request("/trips/" + trip.id + "/leave", "POST"); router.replace("/trips"); });
    }}><LogOut size={16} aria-hidden="true" /><span>Leave this trip</span></button></nav>}
    <nav aria-label="Switch trip">
      <p>Open a trip</p>
      {trips.map(entry => <button key={entry.id} type="button" onClick={event => {
        (event.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
        switchTrip(entry.id);
      }} disabled={busy} aria-current={trip?.id === entry.id || undefined}>
        <MapPin size={16} aria-hidden="true" /><span>{entry.name}{entry.start_date ? <small> · {dateRange(entry)}</small> : null}{entry.archived ? " · Archived" : ""}</span>{trip?.id === entry.id && <Check size={15} aria-hidden="true" />}
      </button>)}
      <button type="button" onClick={() => switchTrip("sample")} disabled={busy}><MapPin size={16} aria-hidden="true" /><span>Chengdu sample itinerary</span>{trip?.id === "sample" && <Check size={15} aria-hidden="true" />}</button>
      <button type="button" onClick={() => switchTrip("sample-lisbon")} disabled={busy}><MapPin size={16} aria-hidden="true" /><span>Lisbon sample itinerary</span>{trip?.id === "sample-lisbon" && <Check size={15} aria-hidden="true" />}</button>
    </nav>
  </StudioMenu>;

  if (!trip) return <>
    <div className="tp-app tp-app-state">
      <header className="tp-titlebar">
        <div className="tp-titlebar-main">
          <Link className="tp-brand-mark" href="/" aria-label="TripWeave home"><Route size={20} aria-hidden="true" /></Link>
          {menu}
          <span className="tp-brand-name">TripWeave</span>
        </div>
        <div className="tp-titlebar-actions">
          {accountButton}
          <button className="button primary tp-new-trip" onClick={() => open("create")} disabled={busy || loading}><Plus size={16} aria-hidden="true" /> <span className="tp-new-trip-label">New trip</span></button>
        </div>
      </header>
      <main className="tp-state-main" id="itinerary" aria-busy={loading}>
        {loading && <AtlasLoading>Loading your planning studio…</AtlasLoading>}
        {!loading && unavailable && <section className="route-state" aria-labelledby="trip-unavailable">
          <h1 id="trip-unavailable">{unavailable === "sign-in" ? "Sign in to open this trip" : "This trip is unavailable"}</h1>
          <p>{unavailable === "sign-in" ? "Use the account with access to this itinerary." : "The link may be out of date, or your account may no longer have access."}</p>
          <div className="journey-actions">
            {unavailable === "sign-in" && <button className="button primary" onClick={() => open("sign-in")}>Sign in to this trip</button>}
            <Link className="button secondary" href="/trips">My trips</Link>
            <Link className="button quiet" href={sampleHref("lisbon")}>Explore a sample</Link>
          </div>
        </section>}
        {!loading && !unavailable && <><p role="alert" className="message error">{error}</p><button className="button secondary" onClick={() => void boot()}>Retry</button></>}
      </main>
    </div>
    {dialog}
  </>;

  const dayIndex = dates.indexOf(day);
  const dayNames = activities.map(activity => activity.place.name);
  const allCommitments = fixedItems?.key === tripKey ? fixedItems.items : [];
  const tripTitle = <>
    <Link className="tp-brand-mark" href="/" aria-label="TripWeave home"><Route size={20} aria-hidden="true" /></Link>
    {menu}
    <div className="tp-trip-title">
      <h1 id="trip-title">{trip.name}</h1>
      {editable ? <button type="button" className="tp-trip-dates" onClick={() => open("trip")} disabled={busy} title="Edit trip dates">
        <CalendarDays size={15} aria-hidden="true" />{dateRange(trip)}</button> :
        <span className="tp-trip-dates"><CalendarDays size={15} aria-hidden="true" />{dateRange(trip)}</span>}
      {trip.placeholder_dates && <><SampleDates />{editable &&
        <button type="button" className="tp-link-button" disabled={busy} onClick={() => open("dates")}>Choose dates</button>}</>}
      {trip.destinations.length > 0 && <span className="tp-trip-places"><MapPin size={14} aria-hidden="true" /><span>{trip.destinations.join(" · ")}</span></span>}
      <span className="tp-save-state" role="status" data-notice={notice || expired ? "" : undefined}>{expired ?
        <>Signed out · <button type="button" className="tp-link-button" onClick={() => { setSignInRequired(true); open("sign-in"); }}>Sign in again</button></> :
        notice ? <><Check size={14} aria-hidden="true" /> {notice}</> :
        preview ? "Sample itinerary" : trip.archived ? "Archived trip" : <><span className="status-dot" /> {trip.role === "viewer" ? "Viewer access" : trip.role === "editor" ? "Editor access" : "Saved"}</>}</span>
    </div>
  </>;
  const tripActions = <>
    {preview && <button className="button secondary tp-copy-sample" onClick={copySample} disabled={busy}><Copy size={15} aria-hidden="true" /> <span className="tp-new-trip-label">Copy sample trip</span></button>}
    {!preview && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("journey")} aria-label="Commitments" title="Commitments"><Ticket size={17} aria-hidden="true" /></button>}
    {editable && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("import")} aria-label="Import visits" title="Import visits"><ListPlus size={17} aria-hidden="true" /></button>}
    {editable && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("trip")} aria-label="Trip details" title="Trip details"><Pencil size={16} aria-hidden="true" /></button>}
    {editable && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("history")} aria-label="Trip history" title="Trip history"><History size={17} aria-hidden="true" /></button>}
    {editable && trip.role === "owner" && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("access")} aria-label="People & sharing" title="People & sharing"><Share2 size={17} aria-hidden="true" /></button>}
    {!preview && trip.activities.length > 0 && !trip.placeholder_dates && <a className="tp-icon-button tp-in-menu" href={`/api/v1/trips/${trip.id}/calendar`} download
      aria-label="Add to calendar" title="Add to calendar"><CalendarPlus size={17} aria-hidden="true" /></a>}
    {trip.archived && trip.role === "owner" && <button className="button secondary" disabled={busy}
      onClick={() => void run(async () => {
        sync(await request<Trip>("/trips/" + trip.id + "/archive?archived=false", "POST", { revision: trip.revision }));
        setNotice("Trip restored");
      }, true)}>Restore trip</button>}
    {accountButton}
    <button className="button primary tp-new-trip" onClick={() => open("create")} disabled={busy || loading}><Plus size={16} aria-hidden="true" /> <span className="tp-new-trip-label">New trip</span></button>
  </>;


  const scheduleCheck = <ScheduleCheck trip={trip} day={day} activities={activities} editable={editable} busy={busy}
    feasibility={feasibility} proposal={proposal} proposalReview={inlineComparison ? null : proposalReview}
    error={inlineComparison ? null : planningError} showEvidence={showEvidence} onToggleEvidence={() => setShowEvidence(!showEvidence)}
    onLimits={() => open("limits")} onCompareRoute={() => compareDayRoute(false)}
    onCheck={() => void run(async () => {
      setProposal(null);
      setInlineComparison(false);
      setFeasibility(await request<Feasibility>("/trips/" + trip.id + "/feasibility"));
    }, true, setPlanningError)}
    onPropose={() => void run(async () => {
      setInlineComparison(false);
      setProposal(await request<ScheduleProposal>("/trips/" + trip.id + "/schedule-proposals", "POST", { revision: trip.revision }));
    }, true, setPlanningError)}
    onEvidence={(path, method, values) => void run(async () => {
      sync(await request<Trip>("/trips/" + trip.id + "/evidence/" + day + path, method, { ...values, revision: trip.revision }));
      setNotice(method === "PUT" ? "Estimate saved" : "Estimate removed");
    }, true, setPlanningError)} />;

  // One composer stays in view; checks, proposals and draft tools wait behind this disclosure.
  const assistantTools =
    <details className="tp-more-tools" id="planning-tools" open={briefStart || undefined}>
      <summary>Planning tools</summary>
    <div className="tp-assistant-tools">
      <PlanningWorkspace
        trip={trip} day={day} editable={editable} busy={busy} onPreview={previewOnTrip}
        onInspect={id => {
          const row = trip.activities.find(item => item.id === id);
          if (row) { setShowOverview(false); setPanelTab("itinerary"); selectStop(id, row.day); setStudioView("all"); }
        }}
        onApply={(review, action, onSaved, onError) => void run(async () => {
          const saved = await request<Trip>("/trips/" + trip.id + "/schedule-proposals/" + review.id + "/" + action, "POST", {
            revision: action === "undo" ? trip.revision : review.revision,
          });
          sync(saved);
          setNotice(action === "undo" ? "Proposal undone" : "Proposal applied");
          onSaved(saved.revision);
        }, true, onError)} />
      {scheduleCheck}
      {starterAvailable && <details className="studio-drafts tp-tool" id="draft-days" open={briefStart || undefined}>
        <summary>Draft trip days</summary>
        <StarterWorkspace trip={trip} catalog={catalog} onTrip={sync} onRevision={revision => sync({ ...trip, revision })}
          busy={busy} onVisit={(place, date) => { if (window.matchMedia("(min-width: 1180px)").matches) showSuggestion(place, date); }} />
      </details>}
    </div>
    </details>;

  const localChat = <ItineraryChat days={dates.map(date => {
      const stage = trip.stages.find(item => date >= item.start_date && date <= item.end_date);
      return { name: stage?.destination ?? trip.destinations[0] ?? trip.name, date,
        protected: stage?.kind === "travel" || stage?.kind === "rest" };
    })} current={Math.max(1, dayIndex + 1)}
    stops={trip.activities.map(activity => ({ id: activity.id, day: dates.indexOf(activity.day) + 1,
      name: activity.place.name, category: activity.place.category, locked: activity.locked }))}
    editable={timelineEditable} busy={busy} revision={trip.revision} onApply={change => {
      if (change.kind === "remove") return updateActivity("DELETE", "/" + change.stop.id, {}, "Activity removed", () => setSelected(null));
      const chosenDay = dates[change.day - 1];
      if (change.kind === "move") return updateActivity("POST", "/" + change.stop.id + "/move", {
        day: chosenDay, position: trip.activities.filter(activity => activity.day === chosenDay).length,
      }, "Activity moved", () => selectStop(change.stop.id, chosenDay));
      return updateActivity("POST", "", { day: chosenDay, duration_minutes: change.category === "Food" ? 45 : 60,
        place: { name: change.name, category: change.category, latitude: null, longitude: null } }, "Activity added", () => selectDay(chosenDay));
    }}>{assistantTools}</ItineraryChat>;

  const assistant = !preview && <TripAssistant key={trip.id} trip={trip} editable={timelineEditable} busy={busy} currentDay={Math.max(1, dayIndex + 1)}
    onTrip={(value, message) => { if (sync(value)) setNotice(message); }} onAvailability={setAiReady} onOff={setAiOff} onShowPlace={showAssistantPlace}
    onLocate={(messageId, date, stopId) => {
      selectStop(null, date);
      setShowOverview(false);
      setJump({ messageId, date, stopId });
      if (studioView !== "all" || window.matchMedia("(max-width: 1179px)").matches) setStudioView("map");
      requestAnimationFrame(() => document.getElementById("studio-map-day")?.focus());
    }}
    onProposal={setProposed} autoPlan={autoPlan} onAutoPlanned={clearAutoPlan} fallback={localChat}>{assistantTools}</TripAssistant>;


  const itineraryHead = <div className="tp-tabs" role="group" aria-label="Itinerary panel">
    {([["itinerary", "Itinerary"], ["ideas", "Ideas"], ["bookings", "Bookings"]] as const).map(([value, label]) =>
      <button key={value} type="button" aria-pressed={panelTab === value} onClick={() => setPanelTab(value)}>{label}</button>)}
  </div>;

  const dayPills = <div className="tp-day-strip">
    <nav className="days tp-day-pills" aria-label="Trip days" data-wrap={dates.length <= 7 || undefined}>
      <button type="button" className="tp-overview-pill" aria-pressed={showOverview} onClick={() => { setShowOverview(true); selectStop(null); }}>Overview</button>
      {dates.map((date, index) => <button key={date} type="button" className={date === dropDate ? "drop-target" : ""}
        aria-label={`Day ${index + 1}, ${dateLabel(date, { weekday: "short", month: "short", day: "numeric" })}`}
        aria-pressed={!showOverview && day === date} onClick={() => selectDay(date)} style={{ "--day": dayColors[date] } as CSSProperties}
        onDragOver={event => { if (canEdit && dragId.current) { event.preventDefault(); setDropDate(date); } }}
        onDragLeave={() => setDropDate("")}
        onDrop={event => {
          const count = trip.activities.filter(item => item.day === date && item.id !== dragId.current).length;
          if (canEdit) drop(event, date, count);
        }}>
        {dateLabel(date, { month: "short", day: "numeric" })}
      </button>)}
    </nav>
  </div>;

  const overview = <StudioOverview trip={trip} dates={dates} dayColors={dayColors} weatherDays={weather?.key === weatherKey ? weather.days : undefined}
    preview={preview} editable={timelineEditable} busy={busy} onDay={selectDay} onStop={(id, date) => { setShowOverview(false); selectStop(id, date); }}
    onNotes={notes => run(async () => {
      sync(await request<Trip>(`/trips/${trip.id}/notes`, "PUT", { notes, revision: trip.revision }));
      setNotice("Trip notes saved");
    }, true)} />;

  const dayCost = costLevel(activities);
  const sky = weather?.key === weatherKey ? weather.days.find(item => item.date === day) : undefined;
  const rainy = weather?.key === weatherKey && day ? drySwap(day, trip.activities, weather.days) : null;
  const dayView = <section className="timeline-panel tp-day" aria-labelledby="day-title" style={{ "--day": dayColors[day] } as CSSProperties}>
    <div className="panel-heading tp-day-head">
      <div><h2 id="day-title">{day && dateLabel(day, dayLong)}{dayNames.length > 0 && <span className="tp-day-names"> · {dayNames.slice(0, 2).join(" · ")}{dayNames.length > 2 && ` + ${dayNames.length - 2} more`}</span>}</h2>
        <p>{activities.length} {activities.length === 1 ? "activity" : "activities"}{stage && " / " + stage.destination}{stage?.kind === "travel" ? " / Travel day" : stage?.kind === "rest" ? " / Rest day" : ""}</p>
        <p className="tp-day-zone"><Clock3 size={13} aria-hidden="true" /><span>Times shown in {timezoneForDay(trip, day)}</span></p>
        {dayCost && <p className="tp-day-cost" title={`Average of the price levels of ${dayCost.count} stops, from Google Maps`}>
          Cost level: <b aria-hidden="true">{dayCost.level === 0 ? "Free" : "$".repeat(dayCost.level)}</b>
          <span className="sr-only">{placePriceLevels[dayCost.level]}</span> · {dayCost.count} stops · Google Maps</p>}
        <DayWeatherLine sky={sky} />
        <DaylightLine className="tp-daylight"
          day={daylight?.key === weatherKey ? daylight.days.find(item => item.date === day) : undefined} />
        {!preview && !timelinePreview && activities.some(stop => !stop.locked && stop.place.category !== "Stay") &&
          <CopyDay key={trip.id + day} trip={trip} day={day} trips={trips} onTrip={value => {
            sync(value);
            remember(value);
          }} />}
        {rainy && <RainSwap rainy={rainy} editable={timelineEditable} busy={busy} onSwap={dry => run(async () => {
          const value = await request<Trip>(`/trips/${trip.id}/days/swap`, "POST", { first: day, second: dry, revision: trip.revision });
          sync(value);
          remember(value);
          setNotice(`Swapped with ${dateLabel(dry, { weekday: "long", month: "short", day: "numeric" })}`);
        })} />}</div>
    </div>
    <div className="tp-day-tools">
      {timelineEditable && activities.length > 1 && <button className="tp-link-button optimize-day" type="button" disabled={busy}
        onClick={() => compareDayRoute(true)}><ArrowDownUp size={15} aria-hidden="true" /> Optimize route</button>}
      <span className="tp-spacer" />
      {timelineEditable && history?.revision === trip.revision && <>
        <button type="button" className="tp-icon-button" aria-label="Undo edit" title="Undo edit" disabled={busy || !history.past.length} onClick={() => restoreEdit("past")}><Undo2 size={16} aria-hidden="true" /></button>
        <button type="button" className="tp-icon-button" aria-label="Redo edit" title="Redo edit" disabled={busy || !history.future.length} onClick={() => restoreEdit("future")}><Redo2 size={16} aria-hidden="true" /></button>
      </>}
      {timelineEditable && <button className="button secondary tp-add" onClick={() => open("activity")} disabled={busy}><Plus size={15} aria-hidden="true" /> Add activity</button>}
    </div>
    {inlineComparison && (planningError ? <p className="message error" role="alert">{planningError}</p> :
      proposal && (proposal.route?.day === day || (!proposal.route && (!proposal.changes.length ||
        proposal.changes.some(change => activities.some(activity => activity.id === change.activity_id))))) && proposalReview)}
    {!!commitments.length && <section className="studio-fixed-items" aria-label="Fixed commitments for this day">
      {commitments.map(item => <div key={item.id}><LockKeyhole size={14} aria-hidden="true" />
        <span><strong>{item.title}</strong><small>{item.trip_day === day ?
          item.start.time.slice(0, 5) + " · " + item.start.timezone : "Continues today"} · {item.category ?? item.kind}</small></span></div>)}
    </section>}
    {(trip.retimed || trip.time_note) && <p className="tp-travel-notice tp-retimed" role="status">
      {trip.time_note ?? "New times for the new order: " + trip.retimed!.map(item => `${item.name} ${item.start_time.slice(0, 5)}`).join(", ") + "."}
      {trip.retimed && history?.revision === trip.revision && <button type="button" className="tp-link-button" disabled={busy}
        onClick={() => restoreEdit("past")}><Undo2 size={14} aria-hidden="true" /> Undo</button>}
    </p>}
    {currentRoutes === "daily-limit" && <p className="tp-travel-notice" role="status">Live travel times paused until tomorrow. Showing estimates.</p>}
    {activities.length > 0 && <p id="stop-keys" className="sr-only">Up and Down arrows go between stops. Left and Right reach
      the directions and photo credit links.{timelineEditable && " Alt with Up or Down moves the stop earlier or later."}</p>}
    {activities.length ? <ol className="timeline tp-timeline" onKeyDown={stopKeys}>
      {activities.map((activity, index) => <StudioStop key={activity.id} activity={activity} index={index}
        activities={activities} leg={legs[index - 1]} routedSource={routed?.source ?? "Google Maps"}
        hours={facts?.hours.find(item => item.activity_id === activity.id)} active={selected === activity.id} day={day}
        dayIndex={dayIndex} dates={dates} trip={trip} canEdit={canEdit} timelineEditable={timelineEditable} busy={busy}
        aiReady={aiReady} preview={preview} timelinePreview={Boolean(timelinePreview)} dragId={dragId} actions={stopActions}
        checks={timelinePreview ? [] : warnings.filter(item => item.activity_id === activity.id)} />)}
    </ol> : <div className="empty-day"><CalendarDays size={24} /><strong>No activities planned</strong><span>{editable ? "Add a place to get this day started." : "This day is open."}</span></div>}
    {timelineEditable && <div className="tp-add-actions" role="group" aria-label={`Add to ${dateLabel(day, { weekday: "long" })}`}>
      <button type="button" onClick={() => { setShowOverview(false); setPanelTab("ideas"); }} disabled={busy}><Plus size={15} aria-hidden="true" /> Places</button>
      <Link href={"/trips/" + trip.id + "/commitments"}><Plus size={15} aria-hidden="true" /> Transportation</Link>
      <button type="button" onClick={() => open("activity")} disabled={busy}><Plus size={15} aria-hidden="true" /> Custom activity</button>
    </div>}
    {timelineEditable && aiReady && <button type="button" className="tp-stay-row" disabled={busy} onClick={() => askAssistant(
      `Suggest 3 well-rated places to stay near my day ${Math.max(1, dayIndex + 1)} stops${stage ? " in " + stage.destination : ""}, with a short reason for each`)}>
      <span><BedDouble size={18} aria-hidden="true" /></span><span><strong>Find a place to stay{stage ? " in " + stage.destination : ""}</strong>
        <small>The AI assistant suggests hotels near this day’s stops, with links to check prices</small></span><ChevronRight size={16} aria-hidden="true" /></button>}
    <div className="timeline-note"><CircleHelp size={16} /><span>{preview ? "Opening hours and travel times are unknown." : "Review hours and travel estimates in Schedule check."}{trip.sample && " Sample times are illustrative."}</span></div>
    {photoCity && <small className="tp-credit"><PhotoCredit city={photoCity} /></small>}
  </section>;

  const ideas = preview ? <div className="tp-empty-tab"><Lightbulb size={22} aria-hidden="true" /><strong>Copy this sample to collect ideas</strong>
    <span>Save places and search nearby references in your own copy.</span></div> : <div className="tp-ideas">
    <StudioDiscovery tripId={trip.id} catalog={cityCatalog} activity={focused} saved={savedCatalog} editable={canEdit}
      dayStops={activities.filter(item => item.day === day)} dayNumber={Math.max(1, dayIndex + 1)}
      onAsk={timelineEditable && aiReady ? text => askAssistant(text) : undefined}
      onMap={showSuggestion} onAdd={addSuggestion} onSave={async place => {
        const exists = savedCatalog.includes(place.id);
        await request("/catalog/saved/" + place.id, exists ? "DELETE" : "PUT");
        setSavedCatalog(current => exists ? current.filter(id => id !== place.id) : [...current, place.id]);
      }} />
    <PlaceFinder key={discoveryCity + (discovery?.city === discoveryCity ? discovery.sequence : "")} city={discoveryCity}
      suggestedCategory={discovery?.city === discoveryCity ? discovery.category : undefined}
      onResults={places => setReferences({ city: discoveryCity, places })}
      onMap={showSuggestion} onAdd={canEdit && stage?.kind !== "travel" && stage?.kind !== "rest" ? addSuggestion : undefined}
      onSave={!trip.archived ? async place => {
        await request(`/trips/${trip.id}/suggestions`, "POST", {
          place: { name: place.name, category: place.category, latitude: place.latitude, longitude: place.longitude },
          duration_minutes: place.duration_minutes, note: `Location reference: https://en.wikipedia.org/?curid=${place.article_id}`,
        });
      } : undefined} />
  </div>;

  const bookings = <StudioBookings tripId={trip.id} preview={preview} commitments={allCommitments} />;

  return <>
    <a href="#itinerary" className="skip-link">Skip to itinerary</a>
    <div className="tp-app">
      <main className="tp-app-main" id="itinerary">
        {error && !modal && <p role="alert" className="message error tp-banner-message">{error}</p>}
        {timelinePreview && <div className="message proposal-preview tp-banner-message" id="trip-preview" tabIndex={-1}>
          <div><strong>Viewing proposed schedule</strong><p>The saved itinerary is unchanged.</p></div>
          <button className="button secondary" type="button" onClick={() => setTimelinePreview(null)}>Return to saved itinerary</button>
        </div>}
        <StudioLayout key={trip.id} view={studioView} onView={setStudioView} title={tripTitle} actions={tripActions}
          assistant={assistant} assistantHead={aiOff ? <h2>Quick commands</h2> : undefined} itineraryHead={itineraryHead} itinerary={panelTab === "ideas" ? ideas : panelTab === "bookings" ? bookings : <>
            {dayPills}
            {showOverview ? overview : dayView}
          </>} map={<StudioMap key={trip.id} activities={showOverview && !timelinePreview ? trip.activities : activities}
            day={day} dates={dates} overview={showOverview} allowRouting={!preview} selected={mapSelected} dayColors={dayColors}
            suggestion={suggestion} references={nearby} proposed={proposed} jump={jump}
            locate={timelineEditable && !preview ? { trip,
              cityFor: date => trip.stages.find(item => date >= item.start_date && date <= item.end_date)?.destination || trip.destinations[0] || "",
              onSaved: (value, message) => { if (sync(value)) setNotice(message); } } : undefined}
            onMissing={stop => {
              selectStop(stop.id, stop.day);
              setPanelTab("itinerary");
              if (studioView !== "all") setStudioView("list");
            }} onReview={() => {
              setStudioView(window.matchMedia("(max-width: 1179px)").matches ? "assistant" : "all");
              requestAnimationFrame(() => document.getElementById("pending-review")?.focus());
            }} onAsk={timelineEditable && aiReady ? stop => askAssistant(
              `Is ${stop.place.name} on day ${Math.max(1, dayIndex + 1)} well timed? Check the travel to and from it and suggest a fix if the day is rushed`) : undefined} saved={savedCatalog} catalog={cityCatalog} commitments={commitments} legs={legs} onDay={date => {
              if (date) selectDay(date);
              else { selectStop(null); setShowOverview(true); }
            }}
            onSelect={id => {
              const candidate = suggestion && id === "preview-" + suggestion.id ? suggestion :
                id?.startsWith("preview-") ? [...cityCatalog, ...(nearby ?? [])].find(place => "preview-" + place.id === id) : undefined;
              if (candidate) showSuggestion(candidate);
              else if (id) {
                setShowOverview(false);
                setPanelTab("itinerary");
                selectStop(id, trip.activities.find(item => item.id === id)?.day ?? day);
              } else selectStop(null);
            }} onAdd={canEdit ? addSuggestion : undefined} onDiscover={!preview && discoveryCity ? category => {
              setDiscovery(previous => ({ city: discoveryCity, category, sequence: (previous?.sequence ?? 0) + 1 }));
              setPanelTab("ideas");
              if (studioView !== "all" || window.matchMedia("(max-width: 1179px)").matches) setStudioView("list");
              requestAnimationFrame(() => {
                const search = document.querySelector<HTMLElement>("#studio-place-search summary");
                search?.focus({ preventScroll: true });
                search?.scrollIntoView({ block: "nearest" });
              });
            } : undefined} />} />
      </main>
    </div>
    {dialog}
  </>;
}
