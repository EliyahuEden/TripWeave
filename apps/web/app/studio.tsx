"use client";

import {
  ArrowDown, ArrowDownUp, ArrowLeftRight, ArrowRight, ArrowUp, BedDouble, CalendarDays, Car, Check, ChevronDown, ChevronRight, CircleHelp, Clock3, Footprints, GripVertical,
  CalendarPlus, Copy, History, Lightbulb, ListChecks, ListPlus, LockKeyhole, LogOut, MapPin, MoreHorizontal, Pencil, Plus, Redo2, Route, Share2,
  CloudRain, CloudSun, Ticket, TrainFront, Trash2, Undo2, UserRound, Utensils,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AtlasLoading } from "./atlas-feedback";
import { atlasCity } from "./atlas-shell";
import { StudioMenu } from "./studio-menu";
import { PhotoCredit } from "./public-shell";
import { sampleHref, studioHref, studioTarget, tripReturn } from "./journey-routes";
import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { ActivityForm, Dialog, TripForm, type NewActivity } from "./forms";
import { DraftPlanner } from "./draft-planner";
import { StudioLayout, type StudioView } from "./studio-layout";
import { StudioMap, type DayTravelLeg } from "./studio-map";
import { StudioDiscovery } from "./studio-discovery";
import { PlaceFinder, type MapSuggestion } from "./place-finder";
import { CollaborationPanel } from "./collaboration";
import { PlanningEvidenceEditor } from "./planning-evidence";
import { dayLong, ScheduleProposalDetails, ScheduleResult } from "./planning-review";
import { JourneyDetails } from "./journey-details";
import { ItineraryImport } from "./itinerary-import";
import { PasswordField } from "./password-field";
import { PlaceArea } from "./place-area";
import { ItineraryVersions } from "./itinerary-versions";
import { supportsStarter } from "./trip-alternatives";
import { StarterWorkspace } from "./starter-workspace";
import { PlanningWorkspace } from "./planning-workspace";
import { ItineraryChat } from "./itinerary-chat";
import { matchesPlaceCard, TripAssistant, type PlaceCard, type StopContext } from "./trip-assistant";
import { StopPhoto, StopPhotoCredit } from "./stop-photo";
import { PackingHints } from "./packing-hints";
import { DaylightLine } from "./daylight";
import { CopyDay, CopyTrip } from "./copy-tools";
import { StudioNotes } from "./studio-notes";
import { distanceLabel, durationLabel, walkEstimate } from "./walk-estimate";
import { categoryIcons, dayColor } from "./planner-theme";
import { ApiError, costLevel, dateLabel, dateRange, placePriceLevels, request, timezoneForDay, tripDays, drySwap, type Activity, type Daylight, type DayWeather, type ActivityDetails,
  type Category, type Commitment, type Feasibility, type Identity, type JourneyDraft, type DayRoutes, type PlanningEvidence, type RouteLeg, type SamplePlace, type ScheduleProposal, type Trip, type TripInput, type TripSummary } from "./types";

type Modal = "journey" | "import" | "create" | "trip" | "activity" | "sign-in" | "sign-up" | "limits" | "access" | "history" | null;
const icons = categoryIcons;
const ROUTES_DAILY_LIMIT_DETAIL = "Live travel times are paused until tomorrow (daily limit reached).";
type Settled<T> = Promise<{ value: T } | { error: unknown }>;
const settle = <T,>(promise: Promise<T>): Settled<T> => promise.then(value => ({ value }), (error: unknown) => ({ error }));

/** Everything the studio's first view needs, sent together: each extra round costs a full round trip on phones. */
function bootRequests(address: URL) {
  const target = studioTarget(address);
  const own = target && target !== "sample" && target !== "sample-lisbon";
  return {
    href: address.href,
    me: settle(request<Identity>("/auth/me")),
    places: settle(request<SamplePlace[]>("/sample/places")),
    listing: settle(request<TripSummary[]>("/trips")),
    settings: settle(request<{ timezone: string | null }>("/settings")),
    ownTrip: own ? settle(request<Trip>("/trips/" + target)) : undefined,
    sample: target === "sample-lisbon" ? settle(request<Trip>("/sample/lisbon")) : target === "sample" ? settle(request<Trip>("/sample")) : undefined,
  };
}

// Sent as soon as this code arrives on a studio address, before React has started the page.
let earlyRequests: ReturnType<typeof bootRequests> | null =
  typeof window !== "undefined" && studioTarget(new URL(window.location.href)) ? bootRequests(new URL(window.location.href)) : null;

export default function Studio() {
  const router = useRouter();
  const [studioView, setStudioView] = useState<StudioView>("all");
  const [panelTab, setPanelTab] = useState<"itinerary" | "ideas" | "bookings">("itinerary");
  const [showOverview, setShowOverview] = useState(false);
  const [savedCatalog, setSavedCatalog] = useState<string[]>([]);
  const [suggestion, setSuggestion] = useState<MapSuggestion>();
  const [discovery, setDiscovery] = useState<{ city: string; category: Category; sequence: number }>();
  const [references, setReferences] = useState<{ city: string; places: MapSuggestion[] }>();
  const [dayEvidence, setDayEvidence] = useState<{ key: string; values: PlanningEvidence }>();
  const [weather, setWeather] = useState<{ key: string; days: DayWeather[] }>();
  const [daylight, setDaylight] = useState<{ key: string; days: Daylight[] }>();
  const [dayRoutes, setDayRoutes] = useState<{ key: string; values: DayRoutes | "daily-limit" }>();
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
  const dragId = useRef<string | null>(null);
  const [dropDate, setDropDate] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [aiReady, setAiReady] = useState(false);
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

  const choose = useCallback((value: Trip, url?: URL, keepAddress = false) => {
    const preferredDay = url?.searchParams.get("day");
    const preferredStop = url?.searchParams.get("stop");
    const day = preferredDay && tripDays(value).includes(preferredDay) ? preferredDay : value.start_date;
    const stop = value.activities.find(row => row.day === day && row.id === preferredStop)?.id ?? null;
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
      const sent = earlyRequests?.href === address.href ? earlyRequests : bootRequests(address);
      earlyRequests = null;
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
      const list = profile && "value" in listed ? listed.value : [];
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
    setTrip(value);
    setFeasibility(null);
    setProposal(null);
    setTimelinePreview(null);
    setTrips(current => current.some(entry => entry.id === value.id) ?
      current.map(entry => entry.id === value.id ? value : entry) : [value, ...current]);
    setDay(current => current >= value.start_date && current <= value.end_date ? current : value.start_date);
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
      setModal(null);
      const address = new URL(window.location.href);
      const next = tripReturn(address.searchParams.get("next"));
      if (next) {
        router.replace(next);
        return;
      }
      if (address.searchParams.has("auth")) window.history.replaceState(null, "", "/studio");
      await boot();
      if (creationDraft) setModal("create");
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

  function updateActivity(method: string, suffix: string, data: object, message: string, after?: (value: Trip) => void) {
    if (!trip) return Promise.resolve(false);
    return run(async () => {
      const value = await request<Trip>("/trips/" + trip.id + "/activities" + suffix, method, { ...data, revision: trip.revision });
      sync(value);
      setHistory(previous => ({ revision: value.revision, past: [...(previous?.revision === trip.revision ? previous.past.slice(-19) : []), trip.revision], future: [] }));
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

  const proposalReview = proposal && trip && <div className="check-result proposal" aria-labelledby="proposal-title">
    <h3 id="proposal-title">{proposal.route || proposal.unavailable ? "Day route comparison" : "Proposed timing changes"}</h3>
    <ScheduleProposalDetails proposal={proposal} activities={trip.activities} />
    <div className="proposal-actions">
      {proposal.id && <button className="button secondary" type="button" disabled={busy}
        onClick={() => previewOnTrip(proposal)}>Preview on trip</button>}
      {proposal.id && <button className="button primary" disabled={busy} onClick={() => void run(async () => {
        const saved = await request<Trip>("/trips/" + trip.id + "/schedule-proposals/" + proposal.id + "/apply", "POST", { revision: proposal.revision });
        sync(saved);
        setFeasibility(proposal.result);
        setNotice(proposal.route ? "Route changes applied" : "Timing changes applied");
      }, true, setPlanningError)}>{proposal.route ? "Apply route changes" : "Apply timing changes"}</button>}
      <button className="button quiet" disabled={busy} onClick={() => setProposal(null)}>Dismiss preview</button>
    </div>
  </div>;

  function addSuggestion(place: MapSuggestion) {
    if (place.article_id) {
      updateActivity("POST", "", { day, duration_minutes: place.duration_minutes, start_time: null, locked: false,
        notes: `Location reference: https://en.wikipedia.org/?curid=${place.article_id}`,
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

  const dialog = modal && <Dialog key={modal} title={
      modal === "journey" ? "Commitments" : modal === "import" ? "Import an itinerary" : modal === "create" ? "Create a trip" : modal === "trip" ? "Trip details" :
      modal === "activity" ? editing ? "Edit activity" : "Add an activity" : modal === "limits" ? "Daily planning limits" :
      modal === "access" ? "People & sharing" : modal === "history" ? "Trip history" : modal === "sign-up" ? "Create an account" : "Sign in"
    } onClose={() => {
      setModal(null);
      setError("");
      setSignInRequired(false);
      if (modal === "create") { setCreationDraft(undefined); setImportStart(false); }
      const address = new URL(window.location.href);
      if (trip && (address.searchParams.has("auth") || address.searchParams.has("start"))) {
        window.history.replaceState(null, "", studioHref(trip.id, day));
      }
    }} busy={busy}>
      {error && <p className="message error" role="alert">{error}</p>}
      {(modal === "create" || modal === "trip") && <>
        <TripForm trip={modal === "trip" && trip ? trip : creationDraft ?? (briefStart ? {
          name: "Lisbon itinerary", destinations: ["Lisbon"], start_date: "", end_date: "", timezone: "Europe/Lisbon",
        } : undefined)} defaultZone={defaultZone} onSave={saveTrip}
          action={modal === "trip" ? "Save trip details" : "Create trip"} busy={busy} />
        {modal === "trip" && trip?.role === "owner" && <button type="button" className="button quiet danger" disabled={busy}
          onClick={() => void run(async () => {
            sync(await request<Trip>("/trips/" + trip.id + "/archive", "POST", { revision: trip.revision }));
            setModal(null);
            setNotice("Trip archived");
          }, true)}>Archive trip</button>}
      </>}
      {/* Revision history lives in the History dialog, so this dialog is only the trip's fixed commitments. */}
      {modal === "journey" && trip && <JourneyDetails trip={trip} editable={editable} onTrip={sync} onBusy={setBusy} view="commitments" />}
      {modal === "import" && trip && <ItineraryImport trip={trip} onTrip={sync} onBusy={setBusy} />}
      {modal === "access" && trip && <CollaborationPanel trip={trip} busy={busy} onBusy={setBusy} refreshTrip={sync} />}
      {modal === "history" && trip && <><ItineraryVersions trip={trip} onTrip={sync} />
        <JourneyDetails trip={trip} editable={editable} onTrip={sync} onBusy={setBusy} view="history" /></>}
      {modal === "limits" && trip && <form onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void run(async () => {
          sync(await request<Trip>("/trips/" + trip.id + "/planning-limits", "PUT", {
            revision: trip.revision, daily_limit_minutes: Number(fields.get("limit")) || null,
            preferred_daily_minutes: Number(fields.get("preferred")) || null,
          }));
          setModal(null);
          setNotice("Daily limits saved");
        }, true);
      }}>
        <p className="form-description">Limits apply to time spent on activities each day. The preferred duration flags a gentler pace.</p>
        <label>Daily activity limit in minutes<input name="limit" type="number" min="1" max="1440" defaultValue={trip.daily_limit_minutes ?? ""} /></label>
        <label>Preferred daily activity minutes<input name="preferred" type="number" min="1" max="1440" defaultValue={trip.preferred_daily_minutes ?? ""} /></label>
        <button className="button primary form-submit" disabled={busy}>Save daily limits</button>
      </form>}
      {modal === "activity" && <ActivityForm activity={editing} catalog={cityCatalog} presetPlace={presetPlace} busy={busy}
        onAdd={(value: NewActivity) => updateActivity("POST", "", { ...value, day }, "Activity added", saved => {
          if (!presetPlace) return;
          const added = saved.activities.filter(item => item.day === day).at(-1);
          if (added) selectStop(added.id);
        })}
        onEdit={(value: ActivityDetails) => updateActivity("PUT", "/" + editing?.id, value, "Activity saved")} />}
      {verificationPending && <p role="status">Check your email to verify your account and set your password.</p>}
      {!verificationPending && (modal === "sign-in" || modal === "sign-up") && <form onSubmit={submitAuth}>
        {signInRequired && <p className="form-description">Sign in or create a verified account to save private trips.</p>}
        {modal === "sign-up" && identity && !identity.email && <p className="form-description">Your guest trips will move to this account.</p>}
        <label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label>
        <PasswordField key={modal} isNew={modal === "sign-up"} />
        <button className="button primary form-submit" disabled={busy}>{modal === "sign-in" ? "Sign in" : "Create account"}</button>
        <button type="button" className="button quiet" disabled={busy} onClick={() => open(modal === "sign-in" ? "sign-up" : "sign-in")}>
          {modal === "sign-in" ? "Create an account" : "Use an existing account"}
        </button>
        {modal === "sign-in" && <a className="form-text-link" href="/account" onClick={() => {
          const current = window.location.pathname + window.location.search;
          const target = tripReturn(current) ?? tripReturn(new URL(window.location.href).searchParams.get("next"));
          if (target) sessionStorage.setItem("tripweave-account-return", target);
        }}>Forgot your password?</a>}
      </form>}
    </Dialog>;

  const dayColors = Object.fromEntries(dates.map((date, index) => [date, dayColor(index)]));
  const accountButton = identity?.email ? <button className="tp-icon-button" type="button" aria-label="Sign out" onClick={() => void run(async () => {
    await request("/auth/logout", "POST");
    // Trip mode keeps trips for offline use; they belong to this account, so they go when it signs out.
    if ("caches" in window) await caches.delete("tw-trips-v1").catch(() => false);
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
      {trip.activities.length > 0 && <a href={`/api/v1/trips/${trip.id}/calendar`} download
        onClick={event => (event.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open")}>
        <CalendarPlus size={16} aria-hidden="true" /><span>Add to calendar</span></a>}
    </nav>}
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
      {trip.destinations.length > 0 && <span className="tp-trip-places"><MapPin size={14} aria-hidden="true" /><span>{trip.destinations.join(" · ")}</span></span>}
      <span className="tp-save-state" role="status" data-notice={notice ? "" : undefined}>{notice ? <><Check size={14} aria-hidden="true" /> {notice}</> :
        preview ? "Sample itinerary" : trip.archived ? "Archived trip" : <><span className="status-dot" /> {trip.role === "viewer" ? "Viewer access" : trip.role === "editor" ? "Editor access" : "Saved"}</>}</span>
    </div>
  </>;
  const tripActions = <>
    {preview && <button className="button secondary tp-copy-sample" onClick={copySample} disabled={busy}><Copy size={15} aria-hidden="true" /> <span className="tp-new-trip-label">Copy sample trip</span></button>}
    {!preview && <button className="tp-icon-button" type="button" disabled={busy} onClick={() => open("journey")} aria-label="Commitments" title="Commitments"><Ticket size={17} aria-hidden="true" /></button>}
    {editable && <button className="tp-icon-button" type="button" disabled={busy} onClick={() => open("import")} aria-label="Import visits" title="Import visits"><ListPlus size={17} aria-hidden="true" /></button>}
    {editable && <button className="tp-icon-button" type="button" disabled={busy} onClick={() => open("trip")} aria-label="Trip details" title="Trip details"><Pencil size={16} aria-hidden="true" /></button>}
    {editable && <button className="tp-icon-button" type="button" disabled={busy} onClick={() => open("history")} aria-label="Trip history" title="Trip history"><History size={17} aria-hidden="true" /></button>}
    {editable && trip.role === "owner" && <button className="tp-icon-button" type="button" disabled={busy} onClick={() => open("access")} aria-label="People & sharing" title="People & sharing"><Share2 size={17} aria-hidden="true" /></button>}
    {!preview && trip.activities.length > 0 && <a className="tp-icon-button" href={`/api/v1/trips/${trip.id}/calendar`} download
      aria-label="Add to calendar" title="Add to calendar"><CalendarPlus size={17} aria-hidden="true" /></a>}
    {trip.archived && trip.role === "owner" && <button className="button secondary" disabled={busy}
      onClick={() => void run(async () => {
        sync(await request<Trip>("/trips/" + trip.id + "/archive?archived=false", "POST", { revision: trip.revision }));
        setNotice("Trip restored");
      }, true)}>Restore trip</button>}
    {accountButton}
    <button className="button primary tp-new-trip" onClick={() => open("create")} disabled={busy || loading}><Plus size={16} aria-hidden="true" /> <span className="tp-new-trip-label">New trip</span></button>
  </>;

  const scheduleCheck = <section className="schedule-check tp-tool" aria-labelledby="schedule-check-title">
    <div className="panel-heading">
      <div><h2 id="schedule-check-title">Schedule check</h2><p>Check timing conflicts across all days.</p></div>
      <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
        setProposal(null);
        setInlineComparison(false);
        setFeasibility(await request<Feasibility>("/trips/" + trip.id + "/feasibility"));
      }, true, setPlanningError)}><ListChecks size={16} /> Check schedule</button>
    </div>
    <div className="schedule-tools">
      <button className="button quiet" type="button" aria-expanded={showEvidence}
        onClick={() => setShowEvidence(!showEvidence)}>Planning evidence <ChevronDown size={14} /></button>
      {editable && <button type="button" className="button quiet" disabled={busy} onClick={() => open("limits")}>Daily limits</button>}
      {editable && activities.length > 1 && <button className="button secondary" type="button" disabled={busy}
        onClick={() => compareDayRoute(false)}>Compare day route</button>}
      {Boolean(trip.daily_limit_minutes || trip.preferred_daily_minutes) && <p>
        {trip.daily_limit_minutes ? `Daily limit ${trip.daily_limit_minutes} min` : ""}
        {trip.daily_limit_minutes && trip.preferred_daily_minutes ? " · " : ""}
        {trip.preferred_daily_minutes ? `Preferred ${trip.preferred_daily_minutes} min` : ""}
      </p>}
    </div>
    {planningError && !inlineComparison && <p className="message error" role="alert">{planningError}</p>}
    {feasibility && <div className="check-result" role="status">
      <ScheduleResult result={feasibility} activities={trip.activities} />
      {editable && feasibility.diagnostics.some(item => item.code === "overlap" || item.code === "timeline_out_of_order") && !proposal &&
        <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
          setInlineComparison(false);
          setProposal(await request<ScheduleProposal>("/trips/" + trip.id + "/schedule-proposals", "POST", { revision: trip.revision }));
        }, true, setPlanningError)}>Preview timing changes</button>}
    </div>}
    {!inlineComparison && proposalReview}
    {showEvidence && <PlanningEvidenceEditor key={trip.id + day}
      url={"/trips/" + trip.id + "/evidence/" + day} day={day} timezone={timezoneForDay(trip, day)} activities={activities}
      revision={trip.revision} editable={editable} busy={busy} onChange={(path, method, values) => void run(async () => {
        sync(await request<Trip>("/trips/" + trip.id + "/evidence/" + day + path, method, { ...values, revision: trip.revision }));
        setNotice(method === "PUT" ? "Estimate saved" : "Estimate removed");
      }, true, setPlanningError)} />}
  </section>;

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

  const assistant = !preview && <TripAssistant trip={trip} editable={timelineEditable} busy={busy} currentDay={Math.max(1, dayIndex + 1)}
    onTrip={(value, message) => { sync(value); setNotice(message); }} onAvailability={setAiReady} onShowPlace={showAssistantPlace}
    autoPlan={autoPlan} onAutoPlanned={clearAutoPlan} fallback={localChat}>{assistantTools}</TripAssistant>;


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

  const overview = <section className="timeline-panel signature-overview tp-overview" aria-label="Itinerary overview">
    <h2>Overview</h2>
    <ol className="tp-overview-days">{dates.map(date => {
      const names = trip.activities.filter(item => item.day === date).sort((a, b) => a.position - b.position).map(item => item.place.name);
      const stage = trip.stages.find(item => date >= item.start_date && date <= item.end_date);
      return <li key={date}><button type="button" onClick={() => selectDay(date)} style={{ "--day": dayColors[date] } as CSSProperties}>
        <strong><span className="tp-day-mark" aria-hidden="true" />{dateLabel(date, { weekday: "short", month: "short", day: "numeric" })} · {stage?.destination ?? trip.destinations[0]}
          {stage && stage.kind !== "stay" && <small> · {stage.kind === "travel" ? "Travel day" : "Rest day"}</small>}</strong>
        <span className="tp-chain">{names.length ? names.map((name, index) => <Fragment key={index}>
          {index > 0 && <ArrowRight size={13} aria-label="then" />}<span>{name}</span></Fragment>) : "No activities planned"}</span>
      </button></li>;
    })}</ol>
    {weather?.key === weatherKey && <PackingHints days={weather.days} />}
    {!preview && <CopyTrip trip={trip} />}
    <section className="tp-overview-section" aria-labelledby="unplanned-title">
      <h3 id="unplanned-title">To be planned</h3>
      {trip.activities.some(item => !item.start_time) ? <ul className="tp-unplanned">
        {trip.activities.filter(item => !item.start_time).map(item => <li key={item.id}>
          <button type="button" className="button quiet" onClick={() => {
            setShowOverview(false);
            selectStop(item.id, item.day);
          }}><span>{item.place.name}</span><small>{dateLabel(item.day, { month: "short", day: "numeric" })}</small></button>
        </li>)}
      </ul> : <p className="tp-overview-empty">Stops without a start time will appear here.</p>}
    </section>
    <StudioNotes key={trip.id} notes={trip.notes ?? ""} editable={timelineEditable} busy={busy} onSave={notes => run(async () => {
      sync(await request<Trip>(`/trips/${trip.id}/notes`, "PUT", { notes, revision: trip.revision }));
      setNotice("Trip notes saved");
    }, true)} />
  </section>;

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
        {sky && <p className="tp-day-weather" title={`Forecast for ${sky.city}, updated hourly`}>
          {sky.rain_mm >= 3 ? <CloudRain size={13} aria-hidden="true" /> : <CloudSun size={13} aria-hidden="true" />}
          <span>{sky.low_c === sky.high_c ? sky.high_c : `${sky.low_c}–${sky.high_c}`} °C · {sky.rain_mm >= 0.5 ? `${sky.rain_mm} mm rain, 8 am to 8 pm` : "Dry, 8 am to 8 pm"} ·{" "}
            <a href="https://www.met.no/en" target="_blank" rel="noreferrer">MET Norway</a></span></p>}
        <DaylightLine className="tp-daylight"
          day={daylight?.key === weatherKey ? daylight.days.find(item => item.date === day) : undefined} />
        {!preview && !timelinePreview && activities.some(stop => !stop.locked && stop.place.category !== "Stay") &&
          <CopyDay key={trip.id + day} trip={trip} day={day} trips={trips} onTrip={value => {
            sync(value);
            setHistory(previous => ({ revision: value.revision, past: [...(previous?.revision === trip.revision ? previous.past.slice(-19) : []), trip.revision], future: [] }));
          }} />}
        {rainy && <div className="tp-day-rain" role="note">
          <p>Rain is likely and {rainy.outdoor} stops are outdoors.{!rainy.dry && " No dry day in this city to swap with."}</p>
          {rainy.dry && timelineEditable && <button type="button" className="button quiet" disabled={busy} onClick={() => run(async () => {
            const value = await request<Trip>(`/trips/${trip.id}/days/swap`, "POST", { first: day, second: rainy.dry!.date, revision: trip.revision });
            sync(value);
            setHistory(previous => ({ revision: value.revision, past: [...(previous?.revision === trip.revision ? previous.past.slice(-19) : []), trip.revision], future: [] }));
            setNotice(`Swapped with ${dateLabel(rainy.dry!.date, { weekday: "long", month: "short", day: "numeric" })}`);
          })}>Swap with {dateLabel(rainy.dry.date, { weekday: "short", month: "short", day: "numeric" })} (dry)</button>}
        </div>}</div>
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
      (proposal?.route?.day === day || (proposal?.unavailable && !proposal.route)) && proposalReview)}
    {!!commitments.length && <section className="studio-fixed-items" aria-label="Fixed commitments for this day">
      {commitments.map(item => <div key={item.id}><LockKeyhole size={14} aria-hidden="true" />
        <span><strong>{item.title}</strong><small>{item.trip_day === day ?
          item.start.time.slice(0, 5) + " · " + item.start.timezone : "Continues today"} · {item.category ?? item.kind}</small></span></div>)}
    </section>}
    {currentRoutes === "daily-limit" && <p className="tp-travel-notice" role="status">Live travel times paused until tomorrow. Showing estimates.</p>}
    {activities.length > 0 && <p id="stop-keys" className="sr-only">Up and Down arrows go between stops. Left and Right reach
      the directions and photo credit links.{timelineEditable && " Alt with Up or Down moves the stop earlier or later."}</p>}
    {activities.length ? <ol className="timeline tp-timeline" onKeyDown={stopKeys}>
      {activities.map((activity, index) => {
        const Icon = icons[activity.place.category];
        const active = selected === activity.id;
        const transit = legs[index - 1]?.estimate;
        const real = legs[index - 1]?.routed;
        const rough = index > 0 && !transit ? walkEstimate(activities[index - 1].place, activity.place) : null;
        const hours = facts?.hours.find(item => item.activity_id === activity.id);
        return <li key={activity.id} data-active={active} data-stop={activity.id}
          onDragOver={event => { if (canEdit && dragId.current) event.preventDefault(); }}
          onDrop={event => { if (canEdit) drop(event, day, activity.position); }}>
          {index > 0 && (real ? <RoutedLeg leg={real} source={routed?.source ?? "Google Maps"} /> :
            <div className="studio-transit tp-leg"><Footprints size={14} aria-hidden="true" />
            <span>{transit ? <>{transit.minutes} min · {transit.status === "stale" ? "Stale estimate" : "Estimated from previous stop"}<small>{transit.source}</small></> :
              rough ? <>About {rough.minutes} min walk · {distanceLabel(rough.meters)}<small title="Straight-line distance with a detour allowance">estimate</small></> : "Travel time unknown"}</span>
          </div>)}
          <div className="activity-row tp-stop">
            <span className="activity-number tp-stop-index" aria-hidden="true">{activity.position + 1}</span>
            <div className="tp-stop-card">
              <button type="button" className="activity-select" aria-expanded={active} aria-describedby="stop-keys"
                onClick={() => selectStop(active ? null : activity.id)}>
                <StopPhoto activity={activity} icon={<Icon size={22} />} />
                <span className="activity-label"><strong>{activity.place.name}</strong>
                  <PlaceArea activity={activity} className="tp-stop-area" />
                  <small className="activity-time"><span className="tp-stop-clock">{activity.start_time?.slice(0, 5) || "Any time"}</span>
                    {activity.locked && <LockKeyhole size={12} aria-label="Locked start" />}<span aria-hidden="true">·</span>{activity.place.category}</small>
                  <small>Suggested visit: {durationLabel(activity.duration_minutes)}</small>
                  {hours?.status === "estimated" && <small className="tp-stop-hours">{hours.opens_at === null ? "Closed (estimate)" :
                    `Open ${hours.opens_at.slice(0, 5)}–${hours.closes_at?.slice(0, 5)} (estimate)`}</small>}
                  {hours?.status !== "estimated" && activity.place.typical_hours &&
                    <small className="tp-stop-hours">Typical hours: {activity.place.typical_hours} · Google Maps</small>}
                  {activity.place.price_level !== undefined && activity.place.price_level !== null &&
                    <small>Price level: {placePriceLevels[activity.place.price_level]} · Google Maps</small>}
                </span>
                <MoreHorizontal size={18} className="row-chevron" aria-hidden="true" />
              </button>
              <StopPhotoCredit activity={activity} onPhoto />
              {timelineEditable && <span className="drag-handle" draggable={canEdit} aria-hidden="true"
                onDragStart={event => {
                  dragId.current = activity.id;
                  event.dataTransfer.setData("text/plain", activity.id);
                  event.dataTransfer.effectAllowed = "move";
                }} onDragEnd={() => { dragId.current = null; setDropDate(""); }}>
                <GripVertical size={16} />
              </span>}
            </div>
          </div>
          {active && <div className="activity-detail">
            {activity.notes && <p>{activity.notes}</p>}
            {!preview && !timelinePreview && activity.start_time && !trip.activity_starts[activity.id] &&
              <p>Check local start time before traveling.</p>}
            <small>{activity.place.source === "sample" ? "Sample place" : activity.place.provider_place_id ? "Place from Google Maps" : "Manual entry"}{activity.place.hours_status === "estimated" ? " · Estimated hours" :
              activity.place.hours_status === "stale" ? " · Hours estimate is stale" : activity.place.typical_hours ? "" : " · Opening hours unknown"}</small>
            {hours?.status === "estimated" && <small>{hours.opens_at === null ? "Estimated closed" :
              `Estimated opening ${hours.opens_at.slice(0, 5)}–${hours.closes_at?.slice(0, 5)}`} · {hours.source}</small>}
            {activity.place.provider_place_id && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(activity.place.name)}&query_place_id=${encodeURIComponent(activity.place.provider_place_id)}`}
              target="_blank" rel="noreferrer">Check hours and admission on Google Maps</a>}
            {timelineEditable && aiReady && <div className="activity-actions tp-stop-ai" role="group" aria-label="AI suggestions for this stop">
              {activity.place.latitude !== null && activity.place.longitude !== null &&
                <button type="button" className="button quiet" disabled={busy} onClick={() => askAssistant(
                  `Find food nearby for ${activity.place.name} on day ${dayIndex + 1}.`, { intent: "nearby_food", activity_id: activity.id },
                )}><Utensils size={14} aria-hidden="true" /> Find food nearby</button>}
              {!activity.locked &&
                <button type="button" className="button quiet" disabled={busy} onClick={() => askAssistant(
                  `Find alternatives to ${activity.place.name} on day ${dayIndex + 1}.`, { intent: "alternatives", activity_id: activity.id },
                )}><ArrowLeftRight size={14} aria-hidden="true" /> Find alternatives</button>}
            </div>}
            {timelineEditable && <div className="activity-actions">
              <button type="button" className="button quiet" onClick={() => open("activity", activity)} disabled={busy}><Pencil size={14} /> Edit</button>
              <button type="button" className="icon-button" aria-label="Duplicate activity" disabled={busy} onClick={() => {
                const { name, category, latitude, longitude } = activity.place;
                updateActivity("POST", "", { day, duration_minutes: activity.duration_minutes, notes: activity.notes,
                  place: { name, category, latitude, longitude } }, "Activity duplicated", saved => {
                  const duplicate = saved.activities.filter(item => item.day === day).at(-1);
                  if (duplicate) selectStop(duplicate.id);
                });
              }}><Copy size={15} aria-hidden="true" /></button>
              <button type="button" className="icon-button" aria-label="Move activity up" disabled={busy || activity.position === 0}
                onClick={() => moveTo(activity.id, day, activity.position - 1)}><ArrowUp size={16} /></button>
              <button type="button" className="icon-button" aria-label="Move activity down" disabled={busy || activity.position === activities.length - 1}
                onClick={() => moveTo(activity.id, day, activity.position + 1)}><ArrowDown size={16} /></button>
              <select aria-label="Move activity to another day" value="" disabled={busy || activity.locked || dates.length < 2}
                onChange={event => moveTo(activity.id, event.target.value, trip.activities.filter(item => item.day === event.target.value).length)}>
                <option value="" disabled>Move to day…</option>
                {dates.map((date, index) => date === day ? null : <option key={date} value={date}>Day {index + 1}</option>)}
              </select>
              <button type="button" className="icon-button danger" aria-label="Remove activity" disabled={busy || activity.locked}
                onClick={() => updateActivity("DELETE", "/" + activity.id, {}, "Activity removed", () => setSelected(null))}><Trash2 size={16} /></button>
            </div>}
          </div>}
        </li>;
      })}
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
    <StudioDiscovery catalog={cityCatalog} activity={focused} saved={savedCatalog} editable={canEdit}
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

  const bookings = <section className="tp-bookings" aria-label="Bookings">
    <h2>Bookings</h2>
    <p>Transfers and reservations you have already arranged. Schedule checks keep their times fixed.</p>
    {preview ? <p>Sample trips have no bookings.</p> : allCommitments.length ? <ul>{allCommitments.map(item => <li key={item.id}>
      <span className="tp-booking-icon"><Ticket size={17} aria-hidden="true" /></span>
      <span><strong>{item.title}</strong><small>{dateLabel(item.trip_day, { weekday: "short", month: "short", day: "numeric" })} · {item.start.time.slice(0, 5)} {item.start.timezone} · {item.category ?? item.kind}</small></span>
    </li>)}</ul> : <p className="tp-empty-line">No transfers or reservations yet.</p>}
    {!preview && <Link className="button secondary" href={"/trips/" + trip.id + "/commitments"}><Ticket size={15} aria-hidden="true" /> Manage commitments</Link>}
  </section>;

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
          assistant={assistant} itineraryHead={itineraryHead} itinerary={panelTab === "ideas" ? ideas : panelTab === "bookings" ? bookings : <>
            {dayPills}
            {showOverview ? overview : dayView}
          </>} map={<StudioMap key={trip.id} activities={showOverview && !timelinePreview ? trip.activities : activities}
            day={day} dates={dates} overview={showOverview} allowRouting={!preview} selected={mapSelected} dayColors={dayColors}
            suggestion={suggestion} references={nearby} onAsk={timelineEditable && aiReady ? stop => askAssistant(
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

const legModes = {
  walk: { Icon: Footprints, label: "walk" },
  transit: { Icon: TrainFront, label: "by transit" },
  drive: { Icon: Car, label: "drive" },
} as const;

/** One leg between stops with a routed travel time, its lines, and a link to step-by-step directions. */
function RoutedLeg({ leg, source }: { leg: RouteLeg; source: string }) {
  const { Icon, label } = legModes[leg.mode];
  return <div className="studio-transit tp-leg" data-mode={leg.mode}><Icon size={14} aria-hidden="true" />
    <span><span className="tp-leg-main"><strong>{durationLabel(leg.minutes)}</strong> {label} · {distanceLabel(leg.meters)}</span>
      {leg.lines.length > 0 && <span className="tp-leg-lines">{leg.lines.join(", ")}</span>}
      <small title={leg.typical ? "Timetables for this date are not published yet, so this uses the same weekday and time in a week with timetables." : undefined}>
        {source}{leg.typical ? " · typical timetable" : ""}</small></span>
    <a className="tp-leg-directions" href={leg.directions_url} target="_blank" rel="noreferrer" tabIndex={-1} data-card-link>Directions</a>
  </div>;
}
