import { backendUrl } from "../backend-url";

export async function GET() {
  try {
    const response = await fetch(new URL("/readyz", backendUrl()), { cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (response.ok) return Response.json({ status: "ready" });
  } catch { /* A service restart or failed migration can make the API unavailable. */ }
  return Response.json({ status: "unavailable" }, { status: 503 });
}
