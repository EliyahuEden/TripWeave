import { studioTarget } from "./journey-routes";
import { request, type Identity, type SamplePlace, type Trip, type TripSummary } from "./types";

type Settled<T> = Promise<{ value: T } | { error: unknown }>;
const settle = <T,>(promise: Promise<T>): Settled<T> => promise.then(value => ({ value }), (error: unknown) => ({ error }));

/** Everything the studio's first view needs, sent together: each extra round costs a full round trip on phones. */
function bootRequests(address: URL) {
  const target = studioTarget(address);
  const own = target && target !== "sample" && target !== "sample-lisbon";
  const session = own ? Promise.resolve(true) :
    request<{ signed_in: boolean }>("/auth/session").then(result => result.signed_in);
  const account = <T,>(path: string) => settle(session.then(signedIn => signedIn ? request<T>(path) : null));
  return {
    href: address.href,
    me: account<Identity>("/auth/me"),
    places: settle(request<SamplePlace[]>("/sample/places")),
    listing: account<TripSummary[]>("/trips"),
    settings: account<{ timezone: string | null }>("/settings"),
    ownTrip: own ? settle(request<Trip>("/trips/" + target)) : undefined,
    sample: target === "sample-lisbon" ? settle(request<Trip>("/sample/lisbon")) : target === "sample" ? settle(request<Trip>("/sample")) : undefined,
  };
}

// Sent as soon as this code arrives on a studio address, before React has started the page.
let earlyRequests: ReturnType<typeof bootRequests> | null =
  typeof window !== "undefined" && studioTarget(new URL(window.location.href)) ? bootRequests(new URL(window.location.href)) : null;


/** The first view's requests for `address`: the ones already sent on page load when they match, else new ones. */
export function studioRequests(address: URL) {
  const sent = earlyRequests?.href === address.href ? earlyRequests : bootRequests(address);
  earlyRequests = null;
  return sent;
}
