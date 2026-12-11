"""Read side: stats with explicit denominators, and the read-only prediction ledger."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Event, PredictionRevision, PredictionSettlement
from app.domain.leagues import placeholder_league_id, real_league_name, soccer_league_name

# The performance shown to users is about recommended plays only; tracked-but-discarded
# rows (NO BET, BORDERLINE) stay in the database and can be requested explicitly.
DEFAULT_DECISION = "PLAY"
DECISIONS = ("PLAY", "BORDERLINE", "NO BET", "all")
# Markets the engines track but have not promoted yet: never part of the history shown to users.
# The rows stay in the database. Empty since 2026-12-10: the corner markets are shown too.
NOT_PROMOTED_MARKET_PREFIXES: tuple[str, ...] = ()
# Mercati salvati una riga per linea (cards_line_4_5, under_over_2_5, ...): l'app filtra anche per famiglia
# ("cards_line" = tutte le linee). Un mercato esatto (under_over_2_5) resta un filtro esatto.
LINE_FAMILIES = frozenset(
    {"cards_line", "corners_line", "corners_team", "corners_handicap", "team_goals", "under_over"}
)
# Nome mandato dall'app -> nomi con cui il ledger ufficiale salva lo stesso mercato (1X2 arriva come "1x2",
# i cartellini come "cards" con la linea a parte): senza alias quei filtri restituivano zero righe.
MARKET_ALIASES = {"h2h": ("1x2",), "1x2": ("h2h",), "cards_line": ("cards",)}
# Mercati "colpo": marcatori, cartellini giocatore, risultato esatto. Un colpo non si puo' misurare con una
# percentuale: restano fuori da OGNI conteggio (totali, tipologie, gruppi, breakdown, elenco) e compaiono solo,
# se presi, in `compute_hits`.
HIT_MARKET_PREFIXES = (
    "risultato_esatto", "correct_score", "exact_score",
    "scorer", "marcator", "anytime_scorer", "first_scorer",
    "player_card", "player_yellow", "player_booking",
    # nomi reali di Soccer-Oracle: player_anytime_goalscorer, player_yellow_card
    "player_anytime", "player_goal",
)
# Mercati nuovi: contati solo nella loro tipologia, mai nel totale generale (che resta quello storico).
NEW_MARKETS = frozenset(
    {"dnb", "multigol", "handicap_games", "number_of_sets", "tiebreak_in_match", "first_set_games"}
)
# Mercati nuovi del calcio con una riga per linea/squadra (fotografati dal BFF, senza quota): come NEW_MARKETS.
NEW_MARKET_PREFIXES = (
    "team_goals_", "corners_team_", "corners_handicap_", "handicap_home_1", "handicap_away_1", "combo_",
)

# (sport, id tipologia, etichetta). L'Under/Over del calcio e' una tipologia per linea.
_FOOTBALL_TYPES = {
    "h2h": ("esito", "Esito 1X2"), "1x2": ("esito", "Esito 1X2"), "match_winner": ("esito", "Esito 1X2"),
    "dc": ("doppia_chance", "Doppia chance"), "double_chance": ("doppia_chance", "Doppia chance"),
    "dnb": ("draw_no_bet", "Draw No Bet"),
    "goal_no_goal": ("goal_no_goal", "Goal/No Goal"), "btts": ("goal_no_goal", "Goal/No Goal"),
    "multigol": ("multigol", "Multigol"),
    "cards": ("cartellini", "Cartellini"),
    "corners": ("corner", "Corner"),
}
# (prefisso, tipologia) dei mercati calcio con una riga per linea/squadra.
_FOOTBALL_PREFIX_TYPES = (
    ("corners_line_", ("corner", "Corner")),
    ("corners_team_", ("corner_squadra", "Corner squadra")),
    ("corners_handicap_", ("handicap_corner", "Handicap corner")),
    ("team_goals_", ("gol_squadra", "Gol squadra")),
    ("handicap_home_1", ("handicap", "Handicap -1")),
    ("handicap_away_1", ("handicap", "Handicap -1")),
    ("combo_", ("combo", "Combo")),
)
_TENNIS_TYPES = {
    "match_winner": ("vincente", "Vincente"), "h2h": ("vincente", "Vincente"),
    "first_set_winner": ("primo_set", "1° set"),
    "over_under_games": ("over_under_game", "Over/Under game"), "total_games": ("over_under_game", "Over/Under game"),
    "handicap_games": ("handicap_game", "Handicap game"),
    "number_of_sets": ("numero_set", "Numero di set"),
    "tiebreak_in_match": ("tie_break", "Tie-break"),
    "first_set_games": ("game_primo_set", "Game 1° set"),
}
_UNDER_OVER = re.compile(r"^under_over_(\d+)_(\d+)$")


def is_hit_market(market: str | None) -> bool:
    m = (market or "").lower()
    return any(m.startswith(p) for p in HIT_MARKET_PREFIXES)


def market_type(sport: str, market: str) -> tuple[str, str]:
    """Tipologia di un mercato: (id, etichetta). Mercati sconosciuti = "altro" (nel totale, come prima)."""
    m = (market or "").lower()
    if sport == "tennis":
        return _TENNIS_TYPES.get(m, ("altro", "Altro"))
    if m in _FOOTBALL_TYPES:
        return _FOOTBALL_TYPES[m]
    u = _UNDER_OVER.match(m)
    if u:
        # Etichetta con la virgola italiana, come nell'app ("Under/Over 2,5").
        return f"under_over_{u.group(1)}_{u.group(2)}", f"Under/Over {u.group(1)},{u.group(2)}"
    if m.startswith("cards_line"):
        return "cartellini", "Cartellini"
    return next((t for prefix, t in _FOOTBALL_PREFIX_TYPES if m.startswith(prefix)), ("altro", "Altro"))


def in_general_total(market: str | None) -> bool:
    """Il totale generale resta quello di sempre: niente mercati colpo e niente mercati nuovi."""
    m = (market or "").lower()
    return not is_hit_market(m) and m not in NEW_MARKETS and not m.startswith(NEW_MARKET_PREFIXES)


STATUSES = ("won", "lost", "void", "pending", "not_placed", "unknown")


@dataclass
class Counts:
    won: int = 0
    lost: int = 0
    void: int = 0
    pending: int = 0
    not_placed: int = 0
    unknown: int = 0

    def add(self, status: str) -> None:
        key = status if status in STATUSES else "unknown"
        setattr(self, key, getattr(self, key) + 1)

    def as_dict(self) -> dict[str, Any]:
        decided = self.won + self.lost
        return {
            **{k: getattr(self, k) for k in STATUSES},
            "total": sum(getattr(self, k) for k in STATUSES),
            # Denominator is declared: only settled won/lost count. Void, pending
            # and not_placed are reported but never treated as losses.
            "decided": decided,
            "win_rate": round(self.won / decided, 4) if decided else None,
        }


def _start(d: date | None) -> datetime | None:
    return datetime.combine(d, time.min, tzinfo=UTC) if d else None


def _end(d: date | None) -> datetime | None:
    return datetime.combine(d, time.max, tzinfo=UTC) if d else None


def _base_query(
    *,
    sport: str | None,
    market: str | None,
    model_name: str | None,
    date_from: date | None,
    date_to: date | None,
    decision: str | None = DEFAULT_DECISION,
    only_hit_markets: bool = False,
):
    q = (
        select(PredictionRevision, PredictionSettlement, Event)
        .join(PredictionSettlement, PredictionSettlement.revision_id == PredictionRevision.id)
        .join(Event, Event.id == PredictionRevision.event_id)
        .where(PredictionRevision.is_official.is_(True))
    )
    for prefix in NOT_PROMOTED_MARKET_PREFIXES:
        q = q.where(~PredictionRevision.market.like(f"{prefix}%"))
    hit_clauses = [PredictionRevision.market.like(f"{p}%") for p in HIT_MARKET_PREFIXES]
    q = q.where(or_(*hit_clauses) if only_hit_markets else ~or_(*hit_clauses))
    if sport:
        q = q.where(PredictionRevision.sport == sport)
    if decision and decision != "all":
        by_decision = PredictionRevision.decision == decision
        # Mercati senza quota (gol squadra, corner squadra, multigol, DNB, ...): nessuna giocata da consigliare,
        # quindi nessuna decisione. Chiesti per nome si vedono; nell'elenco generale restano solo le giocate.
        q = q.where(or_(by_decision, PredictionRevision.decision.is_(None)) if market else by_decision)
    if market:
        clauses = [PredictionRevision.market.in_((market, *MARKET_ALIASES.get(market, ())))]
        if market in LINE_FAMILIES:
            clauses.append(PredictionRevision.market.like(f"{market}\\_%", escape="\\"))
        q = q.where(or_(*clauses))
    if model_name:
        q = q.where(PredictionRevision.model_name == model_name)
    if date_from:
        q = q.where(PredictionRevision.kickoff_at >= _start(date_from))
    if date_to:
        q = q.where(PredictionRevision.kickoff_at <= _end(date_to))
    return q


def _latest_versions_only(rows: list) -> list:
    """Tennis corrections share a logical_id: only the newest version counts."""
    newest: dict[str, int] = {}
    for rev, _s, _e in rows:
        if rev.source == "tennis_published":
            newest[rev.logical_id] = max(newest.get(rev.logical_id, 0), rev.id)
    return [
        r for r in rows if r[0].source != "tennis_published" or newest[r[0].logical_id] == r[0].id
    ]


async def compute_stats(
    session: AsyncSession,
    *,
    sport: str | None = None,
    market: str | None = None,
    model_name: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    decision: str | None = DEFAULT_DECISION,
) -> dict[str, Any]:
    rows = (
        await session.execute(
            _base_query(
                sport=sport,
                market=market,
                model_name=model_name,
                date_from=date_from,
                date_to=date_to,
                decision=decision,
            )
        )
    ).all()
    groups: dict[tuple, Counts] = {}
    types: dict[tuple[str, str], tuple[str, Counts]] = {}
    total = Counts()
    excluded_timing = 0
    rows = _latest_versions_only(rows)
    for rev, sett, _ev in rows:
        # Only publications verifiably made before kickoff enter the performance.
        if rev.pre_match is not True:
            excluded_timing += 1
            continue
        key = (rev.sport, rev.market, rev.model_name, rev.model_version)
        groups.setdefault(key, Counts()).add(sett.status)
        type_id, type_label = market_type(rev.sport, rev.market)
        types.setdefault((rev.sport, type_id), (type_label, Counts()))[1].add(sett.status)
        if in_general_total(rev.market):
            total.add(sett.status)
    return {
        "scope": "official_ledger",
        "filters": {
            "sport": sport,
            "market": market,
            "model_name": model_name,
            "decision": decision or DEFAULT_DECISION,
            "from": date_from.isoformat() if date_from else None,
            "to": date_to.isoformat() if date_to else None,
            "date_field": "kickoff_at (UTC)",
        },
        "totals": total.as_dict(),
        "groups": [
            {
                "sport": k[0],
                "market": k[1],
                "model_name": k[2],
                "model_version": k[3],
                **c.as_dict(),
            }
            for k, c in sorted(groups.items(), key=lambda kv: tuple(str(x) for x in kv[0]))
        ],
        "by_type": [
            {"sport": k[0], "type": k[1], "label": label, **c.as_dict()}
            for k, (label, c) in sorted(types.items(), key=lambda kv: kv[0])
        ],
        "excluded_not_pre_match": excluded_timing,
        "notes": [
            "totals esclude Multigol, Draw No Bet, Handicap game e Numero di set (solo in by_type); "
            "marcatori, cartellini giocatore e risultato esatto non entrano in nessuna percentuale "
            "(vedi /history/hits).",
            "win_rate = won / (won + lost); void, pending e not_placed sono riportati ma non contati.",
            "Le conteggi sono aggregati per gruppo; nessuna media dei win rate.",
            "Solo pubblicazioni ufficiali del provider con captured_at precedente al calcio d'inizio.",
            "Per default solo le giocate consigliate (decision = PLAY); "
            "decision=all include anche NO BET e BORDERLINE.",
        ],
    }


async def list_ledger(
    session: AsyncSession,
    *,
    sport: str | None = None,
    market: str | None = None,
    status: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = 50,
    offset: int = 0,
    decision: str | None = DEFAULT_DECISION,
) -> dict[str, Any]:
    q = _base_query(
        sport=sport,
        market=market,
        model_name=None,
        date_from=date_from,
        date_to=date_to,
        decision=decision,
    )
    if status:
        q = q.where(PredictionSettlement.status == status)
    q = q.order_by(PredictionRevision.kickoff_at.desc(), PredictionRevision.id.desc())
    rows = (await session.execute(q.limit(limit).offset(offset))).all()
    rows = _latest_versions_only(rows)
    items = [
        {
            "revision_id": rev.id,
            "source_ref": rev.source_ref,
            "sport": rev.sport,
            "event_id": ev.id,
            "event_name": ev.name,  # null when the feed never exposed the team names
            "market": rev.market,
            "line": rev.line,
            "selection": rev.selection,
            "probability": rev.probability,
            "odds": rev.odds,
            "model_name": rev.model_name,
            "model_version": rev.model_version,
            "decision": rev.decision,
            "kickoff_at": rev.kickoff_at,
            "published_at": rev.published_at,
            "pre_match": rev.pre_match,
            "settlement": {
                "status": sett.status,
                "source_status": sett.source_status,
                "settled_at": sett.settled_at,
                "actual_outcome": sett.actual_outcome,
                "pnl": sett.pnl,
            },
        }
        for rev, sett, ev in rows
    ]
    return {"items": items, "limit": limit, "offset": offset, "count": len(items)}


async def compute_hits(
    session: AsyncSession,
    *,
    sport: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    decision: str | None = "all",
    limit: int = 100,
) -> dict[str, Any]:
    """"Colpi presi": solo le previsioni dei mercati colpo andate a segno, con evento, scelta e percentuale
    del modello. Nessun conteggio di successo e nessuna percentuale aggregata."""
    q = _base_query(
        sport=sport, market=None, model_name=None, date_from=date_from, date_to=date_to,
        decision=decision, only_hit_markets=True,
    ).where(PredictionSettlement.status == "won")
    q = q.order_by(PredictionRevision.kickoff_at.desc(), PredictionRevision.id.desc())
    rows = _latest_versions_only((await session.execute(q)).all())
    items = [
        {
            "revision_id": rev.id,
            "sport": rev.sport,
            "event_id": ev.id,
            "event_name": ev.name,
            "kickoff_at": rev.kickoff_at,
            "market": rev.market,
            "selection": rev.selection,
            "probability": rev.probability,
        }
        for rev, _sett, ev in rows
        if rev.pre_match is True
    ][:limit]
    return {
        "scope": "official_ledger",
        "items": items,
        "count": len(items),
        "notes": ["Solo colpi presi: nessuna percentuale di successo, le mancate non sono mostrate."],
    }


_VS = re.compile(r"\s+(?:vs\.?|v|-)\s+", re.IGNORECASE)


def _participant_names(ev: Event) -> list[str]:
    """The two sides of a match: stored participants first, else the "A vs B" event name. Never invented."""
    names: list[str] = []
    for p in ev.participants or []:
        name = p.get("name") if isinstance(p, dict) else p if isinstance(p, str) else None
        if isinstance(name, str) and name.strip():
            names.append(name.strip())
    if len(names) >= 2:
        return names[:2]
    if ev.name:
        parts = [x.strip() for x in _VS.split(ev.name, maxsplit=1) if x.strip()]
        if len(parts) == 2:
            return parts
    return names


def _competition_label(ev: Event, known_names: dict[tuple[str, str], str]) -> str:
    # "League 138" is a placeholder stored when only the id was known; "League Serie A" is a real name with the
    # prefix the BFF used to add.
    real = real_league_name(ev.competition_name)
    if real:
        return real
    league_id = ev.competition_id or placeholder_league_id(ev.competition_name)
    if league_id:
        # The official ledger carries only the league id: the engine's configured leagues first, then the
        # name another event of the same league already has (seen in the feed). Never invented.
        return (
            (ev.sport == "football" and soccer_league_name(league_id))
            or known_names.get((ev.sport, league_id))
            or f"Campionato n. {league_id}"
        )
    return "Campionato non indicato"


async def _known_competition_names(session: AsyncSession) -> dict[tuple[str, str], str]:
    rows = (
        await session.execute(
            select(Event.sport, Event.competition_id, Event.competition_name)
            .where(Event.competition_id.is_not(None), Event.competition_name.is_not(None))
            .distinct()
        )
    ).all()
    names: dict[tuple[str, str], str] = {}
    for sport, cid, cname in rows:
        real = real_league_name(cname)
        if real:
            names.setdefault((sport, cid), real)
    return names


def _ranked(entities: dict[str, _Entity]) -> list[dict[str, Any]]:
    """Most "prese" first, then higher rate, then name. Markets of each entity by rate (then by decided)."""
    out = []
    for name, ent in entities.items():
        counts = ent.counts.as_dict()
        markets = []
        for market, mc in ent.markets.items():
            m = mc.as_dict()
            markets.append({
                "market": market, "won": m["won"], "lost": m["lost"], "decided": m["decided"],
                "total": m["total"], "win_rate": m["win_rate"],
            })
        markets.sort(key=lambda m: (-(m["win_rate"] if m["win_rate"] is not None else -1), -m["decided"], m["market"]))
        out.append({"name": name, **counts, "markets": markets})
    out.sort(key=lambda e: (-e["won"], -(e["win_rate"] if e["win_rate"] is not None else -1), -e["decided"], e["name"]))
    return out


@dataclass
class _Entity:
    counts: Counts = field(default_factory=Counts)
    markets: dict[str, Counts] = field(default_factory=dict)


@dataclass
class _Competition:
    counts: Counts = field(default_factory=Counts)
    entities: dict[str, _Entity] = field(default_factory=dict)


async def compute_breakdown(
    session: AsyncSession,
    *,
    sport: str | None = None,
    market: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    decision: str | None = DEFAULT_DECISION,
) -> dict[str, Any]:
    """Per competition: teams / players "involved" in the plays (a play counts for BOTH sides of the match),
    most "prese" first; under each, the market types by rate. Same rules as `compute_stats`: official ledger,
    verifiably pre-match, default only PLAY, markets not promoted yet excluded."""
    rows = (
        await session.execute(
            _base_query(
                sport=sport, market=market, model_name=None, date_from=date_from, date_to=date_to,
                decision=decision,
            )
        )
    ).all()
    rows = _latest_versions_only(rows)
    known_names = await _known_competition_names(session)
    comps: dict[str, _Competition] = {}
    excluded_timing = 0
    without_names = 0
    for rev, sett, ev in rows:
        if rev.pre_match is not True:
            excluded_timing += 1
            continue
        comp = comps.setdefault(_competition_label(ev, known_names), _Competition())
        comp.counts.add(sett.status)
        names = _participant_names(ev)
        if not names:
            without_names += 1
            continue
        for name in dict.fromkeys(names):
            ent = comp.entities.setdefault(name, _Entity())
            ent.counts.add(sett.status)
            ent.markets.setdefault(rev.market, Counts()).add(sett.status)
    competitions = []
    for label, comp in comps.items():
        competitions.append({"competition": label, **comp.counts.as_dict(), "entities": _ranked(comp.entities)})
    competitions.sort(key=lambda c: (-c["won"], -c["decided"], c["competition"]))
    return {
        "scope": "official_ledger",
        "filters": {
            "sport": sport, "market": market, "decision": decision or DEFAULT_DECISION,
            "from": date_from.isoformat() if date_from else None,
            "to": date_to.isoformat() if date_to else None,
        },
        "competitions": competitions,
        "excluded_not_pre_match": excluded_timing,
        "without_participant_names": without_names,
        "notes": [
            "Una giocata conta per entrambe le squadre (o i due giocatori) della partita.",
            "Ordine: più prese prima; a parità, percentuale più alta. I tipi di evento sono per percentuale.",
            "win_rate = prese / (prese + perse); annullate e in attesa non contano come perse.",
        ],
    }
