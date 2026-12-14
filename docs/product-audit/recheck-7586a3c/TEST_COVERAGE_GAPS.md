# Verification record · 14 December 2026

Local Windows workspace at 7586a3c. Production Next build, Chrome projects, disposable local databases and accounts. Standard runs and targeted audit probes are counted separately. A completed observation can reveal a product failure.

Check | Observed result
---|---
apps/api · python -m pytest -q | 497 passed in 186.69 s. Starlette TestClient deprecation and a test-string escape warning.
apps/web · npx tsc --noEmit -p . | Clean. The production build was gated on success.
apps/web · npm run build | Succeeded. Both Chrome suites ran against the production build.
Chrome · npx playwright test | 183 passed, 3 skipped, 2.1 min. No failures requiring --last-failed.
Chrome · npm run test:e2e:ai | 46 passed in 33.1 s using local fake providers.
Additional Chrome probes | 10 gallery, dynamic variant and atlas runs, 6 proposal, batch and manual runs, 2 extra interaction runs and 2 review-to-marker runs completed.
Additional backend probes | Five observation fixtures completed. See the results below. These are outside the 497.
Free and authorized paid evaluation | Both completed. Outputs redirected to [free.json](free.json) and [real.json](real.json) to preserve the checked-in reports.

The three skips were the mobile projects for copying a day and trip, globe landmark-name visibility and keyboard stop navigation. The mobile map-label case previously skipped now passed. No SMTP, physical phone keyboard, real guest migration, interactive concurrent editor pair or production provider outage was verified. PostgreSQL, Redis-backed deployment behavior, external worker failover, human travel acceptance, actual billing, legal terms review and field performance remain outside this run.

## Independent probe results

- Settings logout showed zero private cache entries on desktop and mobile. The old private URL was unavailable offline. In the separate cold case the very first connected page showed the authenticated heading, registered a worker and had three private entries. After 1.5 additional seconds the offline navigation itself failed on both projects. The distinct warmed reload test passed. Add this clean-context path before declaring offline readiness.
- Profile download parsed as tripweave-profile.json with email, preferences and saved_places. The full archive download was also observed. No personal contents are included in this report.
- A deliberately truncated step-only HTTP stream restored “Move lunch later” and displayed a recovery alert. Two sends produced two different request keys on each project. Next test a server commit followed by loss of the final event, including navigating away before reconnect.
- The populated batch returned an error event inside HTTP 200 and retained two stops. A 60-minute Garden visit at 10:00 was extended to 95 and GET agreed. A pending removal stayed waiting after a clarification. The controlled manual intervention preserved the manual stop while the rejected batch still returned true.
- Both proposed markers had pressed state false after clicking the first review map action. Switching to Current showed Castle Viewpoint as a suggestion. Return to review set focus to pending-review at both widths. Add same-name branch cases, missing coordinates, keyboard-only selection and pin-to-list synchronization.
- Simulated authentication on guide creation and guest fallback removed the guide form. Reopening after reload lost start and party size. No real authentication provider was contacted. Include return to the same guide, back navigation and account switching in the regression.
- Atlas checks use overflow, wordmark and WCAG-tagged axe assertions. Additional scans returned empty violation arrays on the guide date form and library at 1440 and 390. They do not measure assistive-technology usability.
- The original 100-state ledger now includes 89 functional checks, six rendered-only and five unverified. Six new checks bring the total to 106. Browser navigation to a blocked offline page counts as a denial check. The [inventory](SCREEN_INVENTORY.md) explicitly identifies all five remaining gaps.

## Controlled worker fixture

This is the disposable observation code for the three new backend experiments. It uses the repository test fixtures, fake providers and a local app. Run from apps/api with PYTHONPATH including the current directory and tests, in a disposable SQLite environment without TRIPWEAVE_TEST_DATABASE_URL. Convert print observations to assertions for regression coverage. No paid provider is needed.

Observed in order of effect, the first worker added Cervejaria Ramiro and the second cleared one stop from day one. Final GET returned zero and both values in done.days were true. The clarification-only case emitted ok=true and zero activities. The manual intervention retained Manual and returned true. No live provider initiated those destructive instructions.

```python
from test_assistant import app, TestClient, DayModel, TwoPlaces, FakeModel, use, call, reply, ask, start_trip, add, plan_days, assistant
from threading import Event
def test_sibling(app,monkeypatch):
 saved=Event()
 class Sibling(DayModel):
  def respond(self,instructions,items,tools,force_reply,timeout):
   if any(str(x.get("content","")).startswith("Plan day 2") for x in items):
    assert saved.wait(15)
    if not any(x.get("type")=="function_call_output" for x in items):
     return [call('update_itinerary',{'operations':[add(None,action="clear_day",day=1,start=None)]})],assistant.Usage()
    return [reply()],assistant.Usage()
   result=super().respond(instructions,items,tools,force_reply,timeout)
   if result[0][0]['name']=='reply': saved.set()
   return result
 use(monkeypatch,Sibling({1:'Cervejaria Ramiro'}),TwoPlaces())
 with TestClient(app) as c:
  t=start_trip(c)
  events=plan_days(c,t['id'],[1,2])
  print("SIBLING",[(e["day"],e.get("changes")) for e in events if e['type']=='itinerary'],events[-1],len(c.get('/api/v1/trips/'+t['id']).json()['activities']))
def test_empty(app,monkeypatch):
 use(monkeypatch,FakeModel([reply('Could you clarify?')]))
 with TestClient(app) as c:
  t=start_trip(c)
  events=plan_days(c,t['id'],[1])
  print("EMPTY",events[-2:],len(c.get('/api/v1/trips/'+t['id']).json()['activities']))
def test_race(app,monkeypatch):
 with TestClient(app) as c:
  t=start_trip(c);url='/api/v1/trips/'+t['id']
  class Race(FakeModel):
   def respond(self,*args,**kwargs):
    if not self.seen:
     assert c.post(url+'/activities',json=dict(revision=t['revision'],day=t['start_date'],place=dict(name='Manual',category='Nature'),duration_minutes=60)).status_code in (200,201)
    return super().respond(*args,**kwargs)
  use(monkeypatch,Race([call("update_itinerary",{"operations":[add(None,action="clear_day",day=1,start=None)]})],[reply()]))
  e=plan_days(c,t['id'],[1])
  print('RACE',e[-1],[x['place']['name'] for x in c.get(url).json()['activities']])
```
