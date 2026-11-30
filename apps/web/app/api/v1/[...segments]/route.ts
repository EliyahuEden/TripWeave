import type { NextRequest } from "next/server";

async function proxy(request: NextRequest, context: { params: Promise<{ segments: string[] }> }) {
  const { segments } = await context.params;
  if (segments.some(segment => !/^[a-z0-9-]+$/.test(segment))) {
    return Response.json({ detail: "API resource not found." }, { status: 404 });
  }
  const backend = process.env.TRIPWEAVE_API_URL || "http://127.0.0.1:8000";
  const url = new URL("/api/v1/" + segments.map(encodeURIComponent).join("/"), backend);
  url.search = request.nextUrl.search;
  const headers = new Headers();
  for (const name of ["content-type", "cookie", "origin"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const method = request.method;
  try {
    const upstream = await fetch(url, {
      method, headers,
      body: method === "GET" ? undefined : await request.text(),
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
      redirect: "error",
    });
    const responseHeaders = new Headers({ "cache-control": "no-store" });
    for (const name of ["content-type", "x-request-id"]) {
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
