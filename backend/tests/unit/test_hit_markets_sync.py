from datetime import UTC, datetime, timedelta

import pytest

from app.domain.models import Event, EventScore, Probability, Selection
from app.persistence import hit_markets_sync as hm
from app.providers.soccer import mapper

KICKOFF = datetime(2026, 12, 9, 19, 45, tzinfo=UTC)


def _row(player, team, prob, *, outcome=None, revision=1, field="scored", name=None):
    return {
        "fixture_id": 9001, "player_id": player, "revision": revision,
        "player_name": f"P{player}" if name is None else name,
        "team_id": team, "team_name": f"T{team}", "league": 135, "kickoff": KICKOFF.isoformat(),
        "probability": prob, "model_version": "m1", "created_at": (KICKOFF - timedelta(hours=1)).isoformat(),
        field: outcome,
    }


def test_player_picks_top_three_per_team_of_latest_revision():
    rows = [_row(i, 10, p, revision=2) for i, p in [(1, 0.1), (2, 0.4), (3, 0.3), (4, 0.2)]]
    rows += [_row(5, 20, 0.5, revision=2), _row(6, 20, 0.9, revision=1)]  # revisione vecchia: esclusa
    assert [r["player_id"] for r in hm.player_picks(rows)] == [2, 3, 4, 5]


def test_player_record_only_with_known_outcome_and_name():
    assert hm.player_record(_row(1, 10, 0.3), hm.SCORER_MARKET, "scored") is None
    assert hm.player_record(_row(1, 10, 0.3, outcome=True, name=""), hm.SCORER_MARKET, "scored") is None
    won = hm.player_record(_row(1, 10, 0.3, outcome=True), hm.SCORER_MARKET, "scored")
    lost = hm.player_record(_row(1, 10, 0.3, outcome=False, field="yellow"), hm.CARD_MARKET, "yellow")
    assert (won.settlement_status, won.selection, won.probability) == ("won", "P1", 0.3)
    assert won.published_at < won.kickoff_at and lost.settlement_status == "lost"
    assert won.source_ref != lost.source_ref and len(won.source_ref) == 32


def _event(status="NS", score=None, corners=None):
    totals = {"corners_home": corners[0], "corners_away": corners[1]} if corners else None
    return Event(id="9001", name="Casa FC vs Ospiti", start_time=KICKOFF, status=status,
                 score=EventScore(home=score[0], away=score[1]) if score else None, actual_totals=totals)


def test_settle_board_markets_without_odds():
    ft = _event("FT", (2, 1), corners=(6, 3))
    assert hm.settle_board("dnb", "dnb_home", ft) == ("won", "2-1")
    assert hm.settle_board("dnb", "dnb_home", _event("FT", (1, 1))) == ("void", "1-1")  # pareggio: rimborso
    assert hm.settle_board("team_goals_home_1_5", "over", ft) == ("won", "2-1")
    assert hm.settle_board("multigol", "1-2", ft) == ("lost", "2-1")
    assert hm.settle_board("handicap_home_1", "home_1", ft) == ("won", "2-1")
    assert hm.settle_board("combo_1x2_ou_2_5", "1_over", ft) == ("won", "2-1")
    assert hm.settle_board("corners_team_home_4_5", "over", ft) == ("won", "corner 6-3")
    assert hm.settle_board("corners_handicap_home_m2_5", "home", ft) == ("won", "corner 6-3")
    # Corner non ancora arrivati: si riprova (None), mai un esito inventato.
    assert hm.settle_board("corners_team_home_4_5", "over", _event("FT", (2, 1))) is None
    assert hm.settle_board("team_goals_home_1_5", "over", _event("AET", (2, 1))) == ("void", None)


def test_settle_exact_only_on_regular_time_result():
    assert hm.settle_exact("2-1", _event("FT", (2, 1))) == ("won", "2-1")
    assert hm.settle_exact("2-1", _event("FT", (1, 1))) == ("lost", "1-1")
    assert hm.settle_exact("2-1", _event("AET", (2, 1))) == ("void", None)
    assert hm.settle_exact("2-1", _event("NS")) is None
    assert hm.settle_exact("2-1", None) is None


class FakeProvider:
    def __init__(self):
        self.event = _event()
        self.detail_calls = 0

    async def get_scorers(self, day):
        return [_row(1, 10, 0.31, outcome=True), _row(2, 10, 0.2, outcome=False), _row(3, 20, 0.05)]

    async def get_player_cards(self, day):
        return [_row(4, 20, 0.22, outcome=True, field="yellow")]

    async def get_events(self, **filters):
        return [self.event]

    async def get_match_predictions(self, fixture_id):
        self.detail_calls += 1
        probs = [Probability(key="2-1", label="2-1", value=0.12), Probability(key="1-1", label="1-1", value=0.1)]
        over = [Probability(key="over", label="Over 1,5", value=0.4), Probability(key="under", label="Under 1,5",
                                                                                  value=0.6)]
        corners = [Probability(key="over", label="Over 4,5", value=0.55),
                   Probability(key="under", label="Under 4,5", value=0.45)]
        dnb = [Probability(key="dnb_home", label="Casa FC", value=0.62),
               Probability(key="dnb_away", label="Ospiti", value=0.38)]
        board = mapper._board_prediction
        return [
            board(hm.EXACT_MARKET, self.event, Selection(id="2-1", name="2-1"), probs,
                  {"model_name": "goal_dist"}, None, None),
            board("team_goals_home_1_5", self.event, Selection(id="under", name="Under 1,5"), over,
                  {"model_name": "goal_matrix"}, None, None),
            board("corners_team_home_4_5", self.event, Selection(id="over", name="Over 4,5"), corners,
                  {"model_name": "corner_matrix"}, None, None),
            board("dnb", self.event, Selection(id="dnb_home", name="Casa FC"), dnb, {}, None, None),
        ]


@pytest.mark.asyncio
async def test_hits_from_players_and_exact_score(tmp_path, monkeypatch):
    pytest.importorskip("greenlet")
    from app.core.config import get_settings
    from app.db import session as db_session
    from app.persistence import history

    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path / 'hits.db'}")
    get_settings.cache_clear()
    assert await db_session.init_db()
    try:
        fake = FakeProvider()
        assert await hm.sync_player_hits(fake, now=KICKOFF + timedelta(hours=3)) == 3
        assert await hm.sync_player_hits(fake, now=KICKOFF + timedelta(hours=3)) == 0  # niente doppioni
        # Fuori finestra: nessuna foto; dentro: una sola foto anche su piu' giri.
        assert await hm.capture_board_markets(fake, now=KICKOFF - timedelta(hours=5)) == 0
        assert await hm.capture_board_markets(fake, now=KICKOFF - timedelta(hours=1)) == 4
        assert await hm.capture_board_markets(fake, now=KICKOFF - timedelta(minutes=30)) == 0
        assert fake.detail_calls == 1
        # Partita in corso: non si regola; finita 2-1 (corner 6-3): tutte e quattro regolate.
        assert await hm.settle_board_markets(fake, now=KICKOFF + timedelta(hours=1)) == 0
        fake.event = _event("FT", (2, 1), corners=(6, 3))
        assert await hm.settle_board_markets(fake, now=KICKOFF + timedelta(hours=3)) == 4
        async with db_session.get_sessionmaker()() as session:
            hits = await history.compute_hits(session, sport="football")
            plays = await history.list_ledger(session, sport="football", limit=50)
            team_goals = await history.list_ledger(session, sport="football", market="team_goals", limit=50)
            corners = await history.list_ledger(session, sport="football", market="corners_team", limit=50)
            dnb = await history.list_ledger(session, sport="football", market="dnb", limit=50)
        async with db_session.get_sessionmaker()() as session:
            stats = await history.compute_stats(session, sport="football", decision="all")
        assert {(h["market"], h["selection"], h["probability"]) for h in hits["items"]} == {
            (hm.SCORER_MARKET, "P1", 0.31),
            (hm.CARD_MARKET, "P4", 0.22),
            (hm.EXACT_MARKET, "2-1", 0.12),
        }
        # Mercati senza quota: nessuna decisione, quindi fuori dall'elenco delle giocate; chiesti per nome ci sono.
        assert plays["items"] == []
        assert [(i["market"], i["selection"], i["settlement"]["status"]) for i in team_goals["items"]] == [
            ("team_goals_home_1_5", "Under 1,5", "lost")
        ]
        assert [(i["market"], i["settlement"]["status"]) for i in corners["items"]] == [
            ("corners_team_home_4_5", "won")
        ]
        assert [(i["market"], i["settlement"]["status"]) for i in dnb["items"]] == [("dnb", "won")]
        # Mercati nuovi senza quota e colpi: fuori dal totale generale, come DNB e Multigol da sempre.
        assert stats["totals"]["total"] == 0
    finally:
        await db_session.close_db()
        get_settings.cache_clear()
