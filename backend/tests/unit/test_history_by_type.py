import json
from dataclasses import replace
from pathlib import Path

import pytest

# Senza greenlet SQLAlchemy asyncio non si importa (ambiente senza dipendenze complete): il modulo si salta.
pytest.importorskip("greenlet")

from app.core.config import get_settings
from app.db import session as db_session
from app.persistence import history
from app.persistence.history import in_general_total, is_hit_market, market_type
from app.persistence.recorder import record_ledger
from app.providers.soccer.ledger import map_ledger_payload

FIXTURE = Path(__file__).parent.parent / "fixtures" / "soccer" / "official_plays.json"


def test_market_types_football_and_tennis():
    assert market_type("football", "h2h") == ("esito", "Esito 1X2")
    assert market_type("football", "dc")[0] == "doppia_chance"
    assert market_type("football", "dnb")[0] == "draw_no_bet"
    assert market_type("football", "goal_no_goal")[0] == "goal_no_goal"
    assert market_type("football", "under_over_2_5") == ("under_over_2_5", "Under/Over 2,5")
    assert market_type("football", "multigol")[0] == "multigol"
    assert market_type("football", "corners_line_9_5") == ("corner", "Corner")
    assert market_type("football", "corners_team_away_4_5")[0] == "corner_squadra"
    assert market_type("football", "corners_handicap_home_m2_5")[0] == "handicap_corner"
    assert market_type("football", "team_goals_home_1_5") == ("gol_squadra", "Gol squadra")
    assert market_type("football", "handicap_away_1")[0] == "handicap"
    assert market_type("football", "combo_gg_ou_2_5")[0] == "combo"
    assert market_type("tennis", "match_winner")[0] == "vincente"
    assert market_type("tennis", "first_set_winner")[0] == "primo_set"
    assert market_type("tennis", "over_under_games")[0] == "over_under_game"
    assert market_type("tennis", "handicap_games")[0] == "handicap_game"
    assert market_type("tennis", "number_of_sets")[0] == "numero_set"
    assert market_type("tennis", "tiebreak_in_match") == ("tie_break", "Tie-break")
    assert market_type("tennis", "first_set_games")[0] == "game_primo_set"


def test_hit_markets_and_general_total():
    for m in ("risultato_esatto", "correct_score", "scorer_anytime", "player_cards_yellow",
              "player_anytime_goalscorer", "player_yellow_card"):
        assert is_hit_market(m) and not in_general_total(m)
    for m in ("multigol", "dnb", "handicap_games", "number_of_sets", "tiebreak_in_match", "first_set_games",
              "team_goals_home_1_5", "corners_team_away_4_5",
              "corners_handicap_home_p0_5", "handicap_home_1", "combo_1x2_ou_2_5"):
        assert not is_hit_market(m) and not in_general_total(m)
    for m in ("h2h", "dc", "goal_no_goal", "under_over_2_5", "match_winner", "over_under_games", "corners_line_9_5"):
        assert in_general_total(m)


@pytest.mark.asyncio
async def test_stats_by_type_and_hits_only_list(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path / 'bytype.db'}")
    get_settings.cache_clear()
    assert await db_session.init_db()
    try:
        base = [r for r in map_ledger_payload(json.loads(FIXTURE.read_text())) if r.settlement_status == "won"][0]
        recs = [
            replace(base, source_ref="m-1", fixture_id="901", market="multigol", settlement_status="won"),
            replace(base, source_ref="m-2", fixture_id="902", market="dnb", settlement_status="lost"),
            replace(base, source_ref="e-1", fixture_id="903", market="risultato_esatto", selection="2-1",
                    probability=0.11, settlement_status="won"),
            replace(base, source_ref="e-2", fixture_id="904", market="risultato_esatto", selection="0-0",
                    settlement_status="lost"),
            replace(base, source_ref="s-1", fixture_id="905", market="scorer_anytime", selection="Rossi",
                    probability=0.31, settlement_status="won"),
            replace(base, source_ref="s-2", fixture_id="906", market="scorer_anytime", selection="Bianchi",
                    settlement_status="lost"),
        ]
        await record_ledger(recs)
        async with db_session.get_sessionmaker()() as session:
            stats = await history.compute_stats(session, sport="football", decision="all")
            listed = await history.list_ledger(session, sport="football", decision="all", limit=200)
            breakdown = await history.compute_breakdown(session, sport="football", decision="all")
            hits = await history.compute_hits(session, sport="football")
        types = {t["type"]: t for t in stats["by_type"]}
        # Mercati nuovi: solo nella loro tipologia, fuori dal totale generale.
        assert types["multigol"]["won"] == 1 and types["draw_no_bet"]["lost"] == 1
        total_before = stats["totals"]["total"]
        assert total_before == sum(
            t["total"] for t in stats["by_type"] if t["type"] not in {"multigol", "draw_no_bet"}
        )
        # Mercati colpo: in nessuna percentuale o elenco.
        for blob in (stats["by_type"], stats["groups"], listed["items"]):
            dumped = [json.dumps(x, default=str) for x in blob]
            assert not any("esatto" in d or "scorer" in d for d in dumped)
        assert not any(
            m["market"] in {"risultato_esatto", "scorer_anytime"}
            for c in breakdown["competitions"] for e in c["entities"] for m in e["markets"]
        )
        # Colpi presi: solo i vinti, con scelta e percentuale.
        assert {(h["market"], h["selection"], h["probability"]) for h in hits["items"]} == {
            ("risultato_esatto", "2-1", 0.11),
            ("scorer_anytime", "Rossi", 0.31),
        }
    finally:
        await db_session.close_db()
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_market_filter_matches_line_families(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path / 'lines.db'}")
    get_settings.cache_clear()
    assert await db_session.init_db()
    try:
        base = map_ledger_payload(json.loads(FIXTURE.read_text()))[0]
        await record_ledger([
            replace(base, source_ref="c-45", fixture_id="911", market="cards_line_4_5", decision="PLAY"),
            replace(base, source_ref="c-55", fixture_id="912", market="cards_line_5_5", decision="PLAY"),
            replace(base, source_ref="h-1", fixture_id="913", market="h2h", decision="PLAY"),
            replace(base, source_ref="u-15", fixture_id="914", market="under_over_1_5", decision="PLAY"),
            replace(base, source_ref="u-45", fixture_id="915", market="under_over_4_5", decision="PLAY"),
            replace(base, source_ref="t-05", fixture_id="916", market="team_goals_home_0_5", decision="PLAY"),
            # Come le salva il ledger ufficiale Soccer: 1X2 come "1x2", cartellini come "cards".
            replace(base, source_ref="x-1", fixture_id="917", market="1x2", decision="PLAY"),
            replace(base, source_ref="k-1", fixture_id="918", market="cards", decision="PLAY"),
        ])

        async def markets(market):
            async with db_session.get_sessionmaker()() as session:
                listed = await history.list_ledger(session, sport="football", market=market, decision="all")
            return sorted(i["market"] for i in listed["items"])

        assert await markets("cards_line") == ["cards", "cards_line_4_5", "cards_line_5_5"]
        assert await markets("cards_line_4_5") == ["cards_line_4_5"]
        assert await markets("h2h") == ["1x2", "h2h"]
        assert await markets("1x2") == ["1x2", "h2h"]
        assert await markets("under_over") == ["under_over_1_5", "under_over_4_5"]
        assert await markets("under_over_1_5") == ["under_over_1_5"]
        assert await markets("team_goals") == ["team_goals_home_0_5"]
    finally:
        await db_session.close_db()
        get_settings.cache_clear()
