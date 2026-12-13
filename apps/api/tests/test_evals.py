import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "evals"))
import plan_eval  # noqa: E402
import prompt_eval  # noqa: E402
import run_eval  # noqa: E402
from tripweave.database import make_engine  # noqa: E402


def test_every_scripted_planning_mistake_is_caught_and_saved_days_hold_up(tmp_path, monkeypatch):
    # Importing tripweave.main builds the default app from DATABASE_URL, and build_app changes it; monkeypatch puts it back.
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{(tmp_path / 'eval.sqlite3').as_posix()}")
    for key, value in run_eval.FREE_ENV.items():
        monkeypatch.setenv(key, value)
    app = run_eval.build_app(tmp_path / "eval.sqlite3")
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        rows = plan_eval.run(client, make_engine(f"sqlite:///{(tmp_path / 'eval.sqlite3').as_posix()}"),
                             plan_eval.scripted_cases(), plan_eval.ScriptedModel, lambda case: plan_eval.FakePlaces(case.far))
    result = plan_eval.summary(rows, meals=False)
    assert [row["id"] for row in rows if row["caught"] is False] == []
    assert result["grounded"] == result["no_conflicts"] == result["cases"] == 24


def test_reading_trip_requests_does_not_get_worse():
    tuned, held_out = prompt_eval.score(prompt_eval.local), prompt_eval.score(prompt_eval.local, prompt_eval.HOLDOUT)
    # The numbers after the reader was last improved; raise them as it gets better. (They started at 3 of 25 and 0 of 15.)
    assert tuned["all_fields_right"] >= 24
    assert held_out["all_fields_right"] >= 3 and held_out["fields"]["destinations"]["right"] >= 13
