"""Runs TripWeave's evaluation and writes the numbers to evals/results/.

    PYTHONPATH=. python evals/run_eval.py            # free: scripted model and fake places, no network
    PYTHONPATH=. python evals/run_eval.py --real --yes-spend   # real OpenAI and Google calls; costs money

The real run reads its keys from the environment (TRIPWEAVE_ENV_FILE pointing at .env.local) and stays inside the
server's own daily spending cap. It plans only the few days in plan_eval.REAL_CASES and reads the prompts with the model.
"""

import argparse
import json
import os
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

# Stand-in caps for the free run: the budget numbers it reports count calls at these caps, not real prices.
FREE_ENV = {
    "TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS": "50000000",
    "TRIPWEAVE_ASSISTANT_CALL_MAX_MICROS": "20000",
    "TRIPWEAVE_PLACE_SEARCH_MAX_MICROS": "32000",
    "TRIPWEAVE_PLACE_PHOTO_MAX_MICROS": "7000",
}


def build_app(database: Path):
    from alembic import command
    from alembic.config import Config
    from tripweave.main import create_app

    url = f"sqlite:///{database.as_posix()}"
    os.environ["DATABASE_URL"] = url
    command.upgrade(Config(str(HERE.parent / "alembic.ini")), "head")
    return create_app(url, embedded_planner=False)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--real", action="store_true", help="use the real OpenAI and Google providers (costs money)")
    parser.add_argument("--yes-spend", action="store_true", help="confirm that the real run may spend money")
    parser.add_argument("--multi-day", action="store_true", help="include an extra paid Lisbon case in real runs")
    parser.add_argument("--out", type=Path, default=HERE / "results", help="folder for the results file")
    args = parser.parse_args(argv)
    if args.real and not args.yes_spend:
        parser.error("--real makes paid OpenAI and Google calls; add --yes-spend to confirm")
    if args.real:
        from tripweave import local_env
        local_env.load_from_setting()  # the keys, when TRIPWEAVE_ENV_FILE points at a key file; set values win
    else:
        for key, value in FREE_ENV.items():
            os.environ[key] = value
        os.environ.pop("OPENAI_API_KEY", None)
        os.environ.pop("TRIPWEAVE_GOOGLE_MAPS_KEY", None)

    from fastapi.testclient import TestClient
    import plan_eval
    import prompt_eval
    import quality_eval
    import travel_outcomes
    from tripweave import assistant, place_search, prompt_model
    from tripweave.database import make_engine

    real_model, real_places = assistant.configured(), place_search.configured()
    if args.real and (real_model is None or real_places is None):
        print("The real run needs OpenAI and Google Places set up (see apps/api/.env.example).", file=sys.stderr)
        return 2

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        app = build_app(Path(folder) / "eval.sqlite3")
        with TestClient(app) as client:
            assert client.post("/api/v1/auth/guest").status_code == 201
            # A second engine on the same database, to read what the run reserved from the daily budget.
            engine = make_engine(os.environ["DATABASE_URL"])
            spent_before = plan_eval._budget(engine)
            if args.real:
                cases = plan_eval.REAL_CASES
                rows = plan_eval.run(client, engine, cases, lambda case: real_model,
                                     lambda case: plan_eval.RecordingPlaces(real_places))
                provider = prompt_model.configured()
                # Reading requests with the model is a separate switch (TRIPWEAVE_PROMPT_MODEL=1); without it the
                # requests are read locally, as the app would.
                prompts = prompt_eval.score(prompt_eval.local if provider is None else
                                            lambda text: prompt_model.enrich(engine, provider, text, prompt_eval.local(text)))
            else:
                cases = plan_eval.scripted_cases()
                rows = plan_eval.run(client, engine, cases, plan_eval.ScriptedModel, lambda case: plan_eval.FakePlaces(case.far))
                prompts = prompt_eval.score(prompt_eval.local)
            outcomes = None
            if not args.real or args.multi_day:
                outcomes = travel_outcomes.run(client, engine, prompt_eval.local,
                                               real_model if args.real else None, real_places)
            whole_run = plan_eval._budget(engine) - spent_before
            quality_result = quality_eval.run()
            held_out = prompt_eval.score(prompt_eval.local, prompt_eval.HOLDOUT)
            held_out_2 = prompt_eval.score(prompt_eval.local, prompt_eval.HOLDOUT2)
            held_out_3 = prompt_eval.score(prompt_eval.local, prompt_eval.HOLDOUT3)

    mode = "real" if args.real else "free"
    optional = (outcomes or {}).get("scripted_multiday") or (outcomes or {}).get("live_multiday")
    result = {"rubric": "saved-days-v3", "reservations": plan_eval.reservations(rows, optional, whole_run),
              "travel_outcomes": outcomes, "mode": mode, "ran_at": datetime.now(UTC).isoformat(timespec="seconds"),
              "prompts": prompts, "prompts_held_out": held_out, "prompts_held_out_2": held_out_2, "prompts_held_out_3": held_out_3, "quality": quality_result, "plans": {"summary": plan_eval.summary(rows, meals=args.real), "rows": rows}}
    out = args.out / f"{mode}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({"prompts": {key: prompts[key] for key in ("cases", "all_fields_right", "fields")},
                      "prompts_held_out": {key: held_out[key] for key in ("cases", "all_fields_right", "fields")},
                      "prompts_held_out_2": {key: held_out_2[key] for key in ("cases", "all_fields_right", "fields")},
                      "prompts_held_out_3": {key: held_out_3[key] for key in ("cases", "all_fields_right", "fields")},
                      "quality": quality_result, "plans": result["plans"]["summary"],
                      "reservations": result["reservations"]}, indent=1))
    for row in rows:
        print(row)
    print("Wrote", out)
    failed = [row["id"] for row in [*rows, *([optional] if optional else [])] if row.get("error")]
    if failed:
        print("Cases that could not be run:", ", ".join(failed), file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
