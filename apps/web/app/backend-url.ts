export function backendUrl() {
  return process.env.TRIPWEAVE_API_URL ||
    (process.env.TRIPWEAVE_API_HOSTPORT ? "http://" + process.env.TRIPWEAVE_API_HOSTPORT : "http://127.0.0.1:8000");
}
