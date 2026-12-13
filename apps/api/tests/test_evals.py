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
    score = {path.name: prompt_eval.score(prompt_eval.local, path)
             for path in (prompt_eval.CASES, prompt_eval.HOLDOUT, prompt_eval.HOLDOUT2)}
    # The numbers after the reader was last improved; raise them as it gets better. They started at 3 of 25, then 0 of 15
    # on each held-out set before it was written against.
    assert score["prompt_cases.json"]["all_fields_right"] == 25
    assert score["prompt_cases_holdout.json"]["all_fields_right"] == 15
    assert score["prompt_cases_holdout2.json"]["all_fields_right"] >= 12


def test_the_quality_evaluation_reads_every_scenario_and_its_scorer_catches_every_flaw():
    import quality_eval

    result = quality_eval.run()
    for split in ("dev", "regression", "holdout"):
        assert result[split]["all_rules_right"] == result[split]["scenarios"], result[split]
    scorer = result["scorer"]
    assert scorer["clean_plans_passed"] == scorer["clean_plans"] and not scorer["false_alarms"]
    assert scorer["flaws_caught"] == scorer["flaws"] >= 90, scorer["missed"]
