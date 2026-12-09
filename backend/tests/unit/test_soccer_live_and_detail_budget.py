"""Tempi del calcio: live in cache e facoltativo, dettaglio partita con un solo tentativo.

Prima un `/live/fixtures` lento (15 s) veniva richiesto a ogni lista e a ogni dettaglio, ripetuto fino a
3 volte e contato dal circuito: la lista impiegava 12-45 s e il dettaglio arrivava al 404 dopo 47 s.
"""

from __future__ import annotations

import asyncio
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
import pytest
import respx

from app.core.config import Settings, get_settings
from app.core.exceptions import ProviderUnavailable
from app.providers.http_utils import load_fixture, request_json, reset_provider_circuits
from app.providers.soccer.client import SoccerProvider

BASE = "https://soccer.test"
FIXTURE_ID = "1552176"
ORACLE_URL = f"{BASE}/dashboard/match/{FIXTURE_ID}/oracle-detail"
MATCH_URL = f"{BASE}/dashboard/match/{FIXTURE_ID}"


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    reset_provider_circuits()
    monkeypatch.setenv("PROVIDER_GET_MAX_ATTEMPTS", "3")
    monkeypatch.setenv("PROVIDER_GET_BACKOFF_SECONDS", "0")
    monkeypatch.setenv("PROVIDER_CIRCUIT_FAILURE_THRESHOLD", "2")
    get_settings.cache_clear()
    yield
    reset_provider_circuits()
    get_settings.cache_clear()


def _settings() -> Settings:
    return Settings(
        soccer_oracle_base_url=BASE,
        soccer_oracle_username="admin",
        soccer_oracle_password="secret",
        use_provider_fixtures=False,
    )


def _today() -> str:
    return datetime.now(ZoneInfo("Europe/Rome")).date().isoformat()


def _mock_login_and_day() -> respx.Route:
    respx.post(f"{BASE}/auth/login").mock(return_value=httpx.Response(200, json={"access_token": "tok"}))
    return respx.get(f"{BASE}/dashboard/day").mock(
        return_value=httpx.Response(200, json={"total": 0, "returned": 0, "rows": []})
    )


@pytest.mark.asyncio
@respx.mock
async def test_optional_call_single_attempt_and_circuit_stays_closed():
    route = respx.get("https://engine.test/live").mock(side_effect=httpx.ReadTimeout("slow"))
    ok = respx.get("https://engine.test/data").mock(return_value=httpx.Response(200, json={"ok": True}))
    async with httpx.AsyncClient(base_url="https://engine.test") as client:
        for _ in range(3):  # oltre la soglia del circuito (2)
            with pytest.raises(ProviderUnavailable):
                await request_json(
                    client, provider="eng", method="GET", path="/live", attempts=1, trip_circuit=False
                )
        assert await request_json(client, provider="eng", method="GET", path="/data") == {"ok": True}
    assert route.call_count == 3  # un tentativo per chiamata, non 3
    assert ok.call_count == 1


@pytest.mark.asyncio
@respx.mock
async def test_live_index_is_shared_and_cached():
    _mock_login_and_day()
    live = respx.get(f"{BASE}/live/fixtures").mock(
        return_value=httpx.Response(200, json={"total": 0, "rows": []})
    )
    provider = SoccerProvider(_settings())
    try:
        await asyncio.gather(*(provider._live_index(None) for _ in range(5)))
        await provider._live_index(_today())
    finally:
        await provider.aclose()
    assert live.call_count == 1


@pytest.mark.asyncio
@respx.mock
async def test_live_failure_is_cached_and_does_not_block_the_day_feed():
    day = _mock_login_and_day()
    live = respx.get(f"{BASE}/live/fixtures").mock(side_effect=httpx.ReadTimeout("slow"))
    provider = SoccerProvider(_settings())
    try:
        for _ in range(3):
            assert await provider.get_predictions(date=_today()) == []
    finally:
        await provider.aclose()
    assert live.call_count == 1
    assert day.call_count >= 3  # il feed del giorno risponde comunque


@pytest.mark.asyncio
@respx.mock
async def test_detail_timeout_goes_straight_to_day_feed():
    day = _mock_login_and_day()
    respx.get(f"{BASE}/live/fixtures").mock(return_value=httpx.Response(200, json={"total": 0, "rows": []}))
    oracle = respx.get(ORACLE_URL).mock(side_effect=httpx.ReadTimeout("slow"))
    match = respx.get(MATCH_URL).mock(
        return_value=httpx.Response(200, json=load_fixture("soccer", "match_detail_envelope.json"))
    )
    provider = SoccerProvider(_settings())
    try:
        await provider.get_predictions(event_id=FIXTURE_ID, date=_today())
    finally:
        await provider.aclose()
    assert oracle.call_count == 1  # nessun nuovo tentativo
    assert match.call_count == 0  # costerebbe uguale: si ripiega sul feed del giorno
    assert day.call_count >= 1


@pytest.mark.asyncio
@respx.mock
async def test_detail_server_error_still_tries_classic_detail():
    _mock_login_and_day()
    respx.get(f"{BASE}/live/fixtures").mock(return_value=httpx.Response(200, json={"total": 0, "rows": []}))
    oracle = respx.get(ORACLE_URL).mock(return_value=httpx.Response(500))
    match = respx.get(MATCH_URL).mock(
        return_value=httpx.Response(200, json=load_fixture("soccer", "match_detail_envelope.json"))
    )
    provider = SoccerProvider(_settings())
    try:
        items = await provider.get_predictions(event_id=FIXTURE_ID, date=_today())
    finally:
        await provider.aclose()
    assert oracle.call_count == 1
    assert match.call_count == 1
    assert items and all(p.event.id == FIXTURE_ID for p in items)
