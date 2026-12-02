# Managed beta release

## Recommended host

Use Render in Frankfurt for a Lisbon pilot. Run Next.js as the public web service, FastAPI as a private service and the planner as a continuously running background worker. Put Postgres and Redis-compatible Key Value in the same private network. The Blueprint selects paid services, including a persistent database. Review the current price in the Render dashboard before provisioning. [Render region and private network](https://render.com/docs/private-network) · [Render pricing](https://render.com/pricing)

The repository includes `render.yaml`. The private API runs migrations before startup, and the web service checks API readiness at `/healthz`. The Blueprint uses CI-gated deploys and internal datastore connection strings. Enable PostGIS on the production database with `CREATE EXTENSION IF NOT EXISTS postgis` when spatial indexing ships. [Render Blueprints](https://render.com/docs/blueprint-spec) · [Supported Postgres extensions](https://render.com/docs/postgresql-extensions)

## Pilot data

The studio has a Lisbon starter under **My trips**. The sample coordinates use the three named community records below. Service hours and transit facts are unknown. [Belém Tower](https://www.wikidata.org/wiki/Q215003) · [Jerónimos Monastery](https://www.wikidata.org/wiki/Q272781) · [Jardim da Torre de Belém](https://www.wikidata.org/wiki/Q6698351)

Evaluate Google Places and Routes for Lisbon walking itineraries. Google documents walking and driving coverage in Portugal. Coverage of a country does not verify any particular opening window. Test actual venues, dated hours, accessibility, and the planned routing mode. Keep route estimates labeled and confirm the display, attribution, and retention policy for the actual billing jurisdiction before connecting provider data. The existing manual evidence table has its own retention policy and should not be used as an unrestricted cache for licensed results. [Portugal coverage](https://developers.google.com/maps/coverage) · [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) · [Routes policies](https://developers.google.com/maps/documentation/routes/policies)

## Account and operations configuration

- Set `TRIPWEAVE_ORIGINS` and `TRIPWEAVE_PUBLIC_URL` to the public HTTPS origin. The hosted profile uses a host-only Secure session cookie and requires verified email, Redis limits and the external worker. Browser writes require the configured HTTPS Origin. Private guest provisioning is disabled. Migrated users should verify their email and sign in again.
- Configure `TRIPWEAVE_SMTP_HOST`, `TRIPWEAVE_SMTP_USER`, `TRIPWEAVE_SMTP_PASSWORD` and `TRIPWEAVE_SMTP_FROM` on the private API. SMTP uses implicit TLS and defaults to port 465. Set `TRIPWEAVE_SMTP_PORT` for a provider that uses another implicit TLS port. Smoke-test verification and password recovery with owned inboxes. [Render SMTP ports](https://render.com/articles/can-i-send-email-over-smtp-from-render)
- The planner uses local rules by default. After approval, configure `TRIPWEAVE_LLM_PROVIDER=openai`, `TRIPWEAVE_OPENAI_MODEL` and `OPENAI_API_KEY` on the worker. Optional cost estimates use `TRIPWEAVE_LLM_INPUT_USD_PER_MILLION` and `TRIPWEAVE_LLM_OUTPUT_USD_PER_MILLION`. The model receives the submitted request, trip day count and selected day number and returns a typed tool call. The deterministic services retain authority over validation and changes. [Function calling](https://developers.openai.com/api/docs/guides/function-calling)
- After approving data use and budget, configure `TRIPWEAVE_TRAVEL_PROVIDER=google` and `TRIPWEAVE_GOOGLE_MAPS_KEY` on the worker. Both providers require consent on each run. In local embedded mode the API process is also the worker. See the [planning safety review](planning-audit.md) for outbound data and storage boundaries.
- Paid calls require approved worker-side reservation ceilings. See the [provider budget settings](local-planning-release.md#gate-for-the-first-live-pilot).
- Scrape bearer-protected `/metrics` on the private API using `TRIPWEAVE_METRICS_TOKEN` and monitor the public readiness path. Configure alert ownership, thresholds and provider spend caps. Test backup restoration into a separate database before inviting pilot travelers.

### Readiness and planner monitoring

`/healthz` on the API reports process liveness. `/readyz` requires the database migration heads packaged with the API and a successful trip table query. Schema-changing releases and rollbacks need a coordinated database and application rollout. An API image from before or after the database revision reports 503 until they match.

- `tripweave_planning_queued` counts all waiting requests, including those older than 24 hours.
- `tripweave_planning_oldest_queued_seconds` measures how long the oldest request has waited. A persistent increase points to backlog or a stalled worker.
- `tripweave_planning_expired_leases` counts jobs whose worker claims have expired. A sustained count warrants checking the worker and database. A transient count can occur during lease recovery.

These gauges expose aggregate queue state. Use the hosting platform’s process monitor to detect worker failure with an empty queue.

## Release gates

Promote the release after the workspace and billing owner approve the Render resources, the HTTPS domain and SMTP sender are configured, and the licensed Lisbon provider has passed a small venue and walking-route evaluation. Rehearse signup, invitation and recovery from an external network. Verify crash recovery, permissions, backup restore, and approved model behavior before collecting pilot feedback.
