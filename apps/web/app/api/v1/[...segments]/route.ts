import type { NextRequest } from "next/server";
import { backendUrl } from "../../../backend-url";

const MAX_BODY_BYTES = 64 * 1024;

async function boundedBody(request: NextRequest) {
  if (!request.body) return undefined;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return bytes.slice(0, length);
    if (length + value.byteLength > MAX_BODY_BYTES) {
      void reader.cancel().catch(() => {});
      return null;
    }
    bytes.set(value, length);
    length += value.byteLength;
  }
}

async function proxy(request: NextRequest, context: { params: Promise<{ segments: string[] }> }) {
  const { segments } = await context.params;
  if (segments.some(segment => !/^[a-z0-9-]+$/.test(segment))) {
    return Response.json({ detail: "API resource not found." }, { status: 404 });
  }
  const backend = backendUrl();
  const url = new URL("/api/v1/" + segments.map(encodeURIComponent).join("/"), backend);
  url.search = request.nextUrl.search;
  const headers = new Headers();
  for (const name of ["content-type", "cookie", "origin"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // Which visitor this is, for rate limits. The host's proxy appends the address it saw, so only the entry it added
  // is believed: TRIPWEAVE_TRUSTED_PROXY_HOPS counts from the right.
  const addressHeader = process.env.TRIPWEAVE_CLIENT_IP_HEADER;
  const secret = process.env.TRIPWEAVE_GATEWAY_SECRET;
  if (addressHeader && secret) {
    const chain = (request.headers.get(addressHeader) ?? "").split(",").map(part => part.trim()).filter(Boolean);
    const client = chain.at(-Number(process.env.TRIPWEAVE_TRUSTED_PROXY_HOPS ?? 1));
    if (client) {
      headers.set("x-tripweave-gateway", secret);
      headers.set("x-tripweave-client", client);
    }
  }
  const method = request.method;
  const path = segments.join("/");
  // The assistant streams progress for up to a few minutes; a place photo answers with a redirect to Google's image host.
  const streaming = /^trips\/[a-z0-9-]+\/assistant\/(messages|outline|plan-days)$/.test(path) && method === "POST";
  // Days planned side by side stream for longer: a long trip is several rounds of a few minutes each.
  const patience = path.endsWith("/plan-days") ? 1_800_000 : streaming ? 200000 : 10000;
  const photo = path === "places/photo" && method === "GET";
  try {
    const body = method === "GET" ? undefined : await boundedBody(request);
    if (body === null) {
      return Response.json({ detail: "Request payload is too large." },
        { status: 413, headers: { "cache-control": "no-store" } });
    }
    const upstream = await fetch(url, {
      method, headers, body,
      // A traveller who stops the assistant closes this request; passing that on stops the work behind it.
      signal: streaming ? AbortSignal.any([request.signal, AbortSignal.timeout(patience)]) : AbortSignal.timeout(patience),
      cache: "no-store",
      redirect: photo ? "manual" : "error",
    });
    if (photo) {
      const location = upstream.headers.get("location");
      if (upstream.status === 302 && location?.startsWith("https://")) {
        return new Response(null, { status: 302, headers: { location, "cache-control": "private, max-age=300" } });
      }
    }
    const responseHeaders = new Headers({ "cache-control": "no-store" });
    if (streaming) responseHeaders.set("x-accel-buffering", "no");
    for (const name of ["content-type", "content-disposition", "x-request-id", "retry-after"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append("set-cookie", cookie);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return Response.json({ detail: "Trip service is unreachable. Check the API and try again." },
      { status: 502, headers: { "cache-control": "no-store" } });
  }
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as DELETE };
