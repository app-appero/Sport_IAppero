import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest

from app.core.exceptions import ProviderResponseError, ProviderUnavailable
from app.jobs import auto_refresh
from app.services import registry

ROME = "Europe/Rome"
HOURS = {9, 13, 18}
CRON_FILE = Path(__file__).resolve().parents[3] / "railway.cron.json"


@pytest.mark.parametrize(
    ("utc", "due"),
    [
        (datetime(2026, 12, 10, 8, 0, tzinfo=UTC), True),   # ora solare: 09 in Italia
        (datetime(2026, 12, 10, 7, 0, tzinfo=UTC), False),  # 08 in Italia
        (datetime(2026, 12, 10, 12, 3, tzinfo=UTC), True),
        (datetime(2026, 12, 10, 17, 1, tzinfo=UTC), True),
        (datetime(2027, 7, 10, 7, 0, tzinfo=UTC), True),    # ora legale: 09 in Italia
        (datetime(2027, 7, 10, 8, 0, tzinfo=UTC), False),   # 10 in Italia
        (datetime(2027, 7, 10, 11, 0, tzinfo=UTC), True),
        (datetime(2027, 7, 10, 16, 0, tzinfo=UTC), True),
    ],
)
def test_is_due_follows_italian_time(utc, due):
    assert auto_refresh.is_due(utc, HOURS, ROME) is due


def test_railway_cron_fires_exactly_once_per_italian_hour_every_day():
    """Ogni giorno, cambio d'ora compreso, il cron UTC copre 9, 13 e 18 una sola volta ciascuna."""
    deploy = json.loads(CRON_FILE.read_text())["deploy"]
    assert deploy["startCommand"] == "python -m app.jobs.auto_refresh"
    minute, hour_field, *_ = deploy["cronSchedule"].split()
    assert minute == "0"
    utc_hours = [int(h) for h in hour_field.split(",")]
    day = date(2026, 1, 1)
    while day < date(2028, 1, 1):
        fired = [
            h for h in utc_hours
            if auto_refresh.is_due(datetime(day.year, day.month, day.day, h, tzinfo=UTC), HOURS, ROME)
        ]
        assert len(fired) == 3, day
        day += timedelta(days=1)


def test_parse_settings_values():
    assert auto_refresh.parse_hours(" 9, 13,18 ") == HOURS
    assert auto_refresh.parse_sports("football, tennis, football") == ["football", "tennis"]
    for bad in ("", "24", "nove"):
        with pytest.raises(ValueError):
            auto_refresh.parse_hours(bad)
    for bad in ("", "basket"):
        with pytest.raises(ValueError):
            auto_refresh.parse_sports(bad)


class _Provider:
    def __init__(self, error=None, fail_times=None):
        self.error = error
        self.fail_times = fail_times  # None = fallisce sempre
        self.calls = []

    async def start_refresh(self, *, force_outside_hours=False):
        self.calls.append(force_outside_hours)
        if self.error and (self.fail_times is None or len(self.calls) <= self.fail_times):
            raise self.error
        return {"ref": "job-1", "message": "avviato"}


@pytest.fixture
def engines(monkeypatch):
    down = ProviderUnavailable("tennis-oracle", "connessione rifiutata")
    providers = {"football": _Provider(), "tennis": _Provider(down)}
    closed, audited = [], []

    async def close():
        closed.append(True)

    async def audit(results):
        audited.append(results)

    monkeypatch.setattr(registry, "get_provider", providers.get)
    monkeypatch.setattr(registry, "close_providers", close)
    monkeypatch.setattr(auto_refresh, "_audit", audit)
    waits = []

    async def sleep(seconds):
        waits.append(seconds)

    monkeypatch.setattr(auto_refresh, "_sleep", sleep)
    providers["waits"] = waits
    yield providers, closed, audited
    from app.core.config import get_settings

    get_settings.cache_clear()  # niente impostazioni dei test qui sopra negli altri test


@pytest.mark.asyncio
async def test_run_once_starts_each_engine_and_reports_failures(engines):
    providers, closed, audited = engines
    results = await auto_refresh.run_once(["football", "tennis"])
    assert results["football"] == {"state": "started", "ref": "job-1", "message": "avviato"}
    assert results["tennis"]["state"] == "error" and results["tennis"]["code"] == "unreachable"
    assert providers["football"].calls == [False]  # mai forzato fuori orario
    assert len(providers["tennis"].calls) == auto_refresh.WAKE_ATTEMPTS  # spento: riprova, poi si arrende
    assert closed and audited == [results]


@pytest.mark.asyncio
async def test_run_once_waits_for_a_sleeping_engine(engines):
    providers, _, _ = engines
    providers["football"] = _Provider(ProviderUnavailable("soccer-oracle", "timeout"), fail_times=1)
    results = await auto_refresh.run_once(["football"])
    assert results["football"]["state"] == "started"
    assert len(providers["football"].calls) == 2 and providers["waits"] == [auto_refresh.WAKE_WAIT_SECONDS]


@pytest.mark.asyncio
async def test_run_once_does_not_retry_a_refusal(engines):
    providers, _, _ = engines
    providers["football"] = _Provider(ProviderResponseError("soccer-oracle", "chiuso", 423))
    results = await auto_refresh.run_once(["football"])
    assert results["football"]["state"] == "error" and results["football"]["code"] == "window_closed"
    assert len(providers["football"].calls) == 1 and providers["waits"] == []


def _settings(monkeypatch, **env):
    from app.core.config import get_settings

    for key, value in env.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    monkeypatch.setattr(auto_refresh, "get_settings", get_settings)


def test_main_skips_outside_the_hours(engines, monkeypatch):
    providers, _, _ = engines
    _settings(monkeypatch, AUTO_REFRESH_SPORTS="football")
    assert auto_refresh.main([], now=datetime(2026, 12, 10, 7, 0, tzinfo=UTC)) == 0
    assert providers["football"].calls == []


def test_main_runs_football_only_by_default(engines, monkeypatch):
    providers, _, _ = engines
    monkeypatch.delenv("AUTO_REFRESH_SPORTS", raising=False)
    _settings(monkeypatch)
    assert auto_refresh.main([], now=datetime(2026, 12, 10, 8, 0, tzinfo=UTC)) == 0
    assert providers["football"].calls == [False] and providers["tennis"].calls == []


def test_main_now_flag_and_failure_exit_code(engines, monkeypatch):
    providers, _, _ = engines
    _settings(monkeypatch, AUTO_REFRESH_SPORTS="tennis")
    assert auto_refresh.main(["--now"], now=datetime(2026, 12, 10, 3, 0, tzinfo=UTC)) == 1
    assert providers["tennis"].calls == [False] * auto_refresh.WAKE_ATTEMPTS


def test_main_disabled(engines, monkeypatch):
    providers, _, _ = engines
    _settings(monkeypatch, AUTO_REFRESH_ENABLED="false")
    assert auto_refresh.main(["--now"]) == 0
    assert providers["football"].calls == []
