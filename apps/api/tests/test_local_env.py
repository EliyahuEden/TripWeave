from tripweave import local_env


def test_local_file_sets_only_tripweave_settings_and_never_overrides(tmp_path, monkeypatch):
    path = tmp_path / ".env.local"
    path.write_text("\n".join([
        "# a comment", "OPENAI_API_KEY='test-value'", "TRIPWEAVE_OPENAI_MODEL=model-a", "TRIPWEAVE_PLACES_PROVIDER=",
        "DATABASE_URL=sqlite:///elsewhere.db", "TRIPWEAVE_ENV_FILE=other.env", "TRIPWEAVE_LLM_PROVIDER=openai", "not a setting",
    ]), encoding="utf-8")
    for key in ("OPENAI_API_KEY", "TRIPWEAVE_OPENAI_MODEL", "TRIPWEAVE_PLACES_PROVIDER", "TRIPWEAVE_ENV_FILE"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("DATABASE_URL", "sqlite:///kept.db")
    monkeypatch.setenv("TRIPWEAVE_LLM_PROVIDER", "already-set")

    assert local_env.load_from_setting() == []  # nothing is read without the opt-in setting
    monkeypatch.setenv("TRIPWEAVE_ENV_FILE", str(path))
    assert local_env.load_from_setting() == ["OPENAI_API_KEY", "TRIPWEAVE_OPENAI_MODEL"]

    import os
    assert os.environ["OPENAI_API_KEY"] == "test-value" and os.environ["TRIPWEAVE_OPENAI_MODEL"] == "model-a"
    assert os.environ["DATABASE_URL"] == "sqlite:///kept.db" and os.environ["TRIPWEAVE_LLM_PROVIDER"] == "already-set"
    assert "TRIPWEAVE_PLACES_PROVIDER" not in os.environ and os.environ["TRIPWEAVE_ENV_FILE"] == str(path)
