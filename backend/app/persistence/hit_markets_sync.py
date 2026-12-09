"""Storico dei mercati "colpo": marcatori, gialli dei giocatori, risultato esatto.

L'engine Soccer non mette questi mercati nel suo registro ufficiale (`/predictions/official/plays`): senza
questa sincronizzazione "Colpi presi" restava vuoto. Si registrano, come righe ufficiali con esito, solo
scelte fatte PRIMA del calcio d'inizio (`pre_match`), mai inventate:

- marcatori e gialli: i primi `TOP_PER_TEAM` per squadra (gli stessi che l'app mostra) dell'ultima revisione
  dell'engine, con l'ora di calcolo dell'engine; si registrano quando l'esito e' noto.
- risultato esatto: l'engine lo calcola a richiesta e non lo salva, quindi il BFF fotografa la scelta nelle
  ore prima del calcio d'inizio e la regola sul punteggio finale.
"""

from __future__ import annotations

import logging
import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.db.models import Event as EventRow
from app.db.models import PredictionRevision, PredictionSettlement
from app.db.session import get_sessionmaker
from app.domain.models import Event, UnifiedPrediction
from app.persistence.recorder import record_ledger
from app.providers.soccer.client import SoccerProvider
from app.providers.soccer.ledger import LedgerRecord
from app.services.registry import get_provider
from app.services.scorers_service import TOP_PER_TEAM

logger = logging.getLogger(__name__)

PLAYER_SOURCE = "soccer_player_hits"
BOARD_SOURCE = "bff_board_capture"
RULE_VERSION = "hit-markets-v1"
SCORER_MARKET = "player_anytime_goalscorer"
CARD_MARKET = "player_yellow_card"
EXACT_MARKET = "risultato_esatto"

PLAYER_DAYS_BACK = 3  # l'engine regola marcatori e gialli dopo la partita: si rilegge qualche giorno
CAPTURE_WINDOW = timedelta(hours=2)  # la foto del risultato esatto si scatta entro 2 ore dal via
SETTLE_AFTER = timedelta(hours=2, minutes=30)
SETTLE_GIVE_UP = timedelta(days=4)

# Risultato esatto = punteggio dei 90': supplementari, rigori, rinvii e sospensioni non si regolano.
_FINAL = {"FT", "FINISHED"}
_VOID = {"AET", "PEN", "ABD", "CANC", "PST", "AWD", "WO", "POSTPONED", "CANCELLED", "ABANDONED"}
_ROME = ZoneInfo("Europe/Rome")
_NS = uuid.UUID("5b0f3c1e-7d2a-4c1b-9e57-6a0d2f8c4b31")


def _ref(key: str) -> str:
    return uuid.uuid5(_NS, key).hex


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _parse(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return _aware(value)
    if not value:
        return None
    try:
        return _aware(datetime.fromisoformat(str(value).replace("Z", "+00:00")))
    except ValueError:
        return None


# --- marcatori e gialli -------------------------------------------------------------------------------


def player_picks(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Primi `TOP_PER_TEAM` per squadra nell'ultima revisione di ogni partita."""
    latest: dict[Any, int] = {}
    for r in rows:
        latest[r.get("fixture_id")] = max(latest.get(r.get("fixture_id"), 0), int(r.get("revision") or 1))
    teams: dict[tuple[Any, Any], list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        if int(r.get("revision") or 1) == latest[r.get("fixture_id")] and r.get("probability") is not None:
            teams[(r.get("fixture_id"), r.get("team_id"))].append(r)
    picks: list[dict[str, Any]] = []
    for players in teams.values():
        players.sort(key=lambda r: -float(r["probability"]))
        picks.extend(players[:TOP_PER_TEAM])
    return picks


def player_record(row: dict[str, Any], market: str, outcome_field: str) -> LedgerRecord | None:
    """Riga ufficiale di un giocatore scelto; None finche' l'esito non e' noto o se mancano i dati."""
    outcome = row.get(outcome_field)
    fixture, player, name = row.get("fixture_id"), row.get("player_id"), row.get("player_name")
    if outcome is None or fixture is None or player is None or not name:
        return None
    league = row.get("league")
    return LedgerRecord(
        source_ref=_ref(f"{market}:{fixture}:{player}:{row.get('revision') or 1}"),
        fixture_id=str(fixture),
        market=market,
        line=None,
        period=None,
        selection=str(name),
        probability=float(row["probability"]),
        odds=None,
        model_name=market,
        model_version=row.get("model_version"),
        decision=None,
        kickoff_at=_parse(row.get("kickoff")),
        published_at=_parse(row.get("created_at")),  # ora di calcolo dell'engine, non la nostra
        competition_id=str(league) if league is not None else None,
        settlement_status="won" if outcome else "lost",
        source_status=None,
        settled_at=None,
        actual_outcome="yes" if outcome else "no",
        pnl=None,
        payload=dict(row),
        source=PLAYER_SOURCE,
        rule_version=RULE_VERSION,
        logical_id=f"soccer_{fixture}_{market}_{player}",
    )


async def _known_refs(source: str, since: datetime) -> set[str]:
    maker = get_sessionmaker()
    if maker is None:
        return set()
    async with maker() as session:
        q = select(PredictionRevision.source_ref).where(
            PredictionRevision.source == source, PredictionRevision.kickoff_at >= since
        )
        return {r for r in (await session.scalars(q)).all() if r}


async def sync_player_hits(provider: Any, *, now: datetime | None = None) -> int:
    now = now or datetime.now(UTC)
    today = now.astimezone(_ROME).date()
    known = await _known_refs(PLAYER_SOURCE, now - timedelta(days=PLAYER_DAYS_BACK + 1))
    records: list[LedgerRecord] = []
    for offset in range(PLAYER_DAYS_BACK):
        day = (today - timedelta(days=offset)).isoformat()
        for market, fetch, field in (
            (SCORER_MARKET, provider.get_scorers, "scored"),
            (CARD_MARKET, provider.get_player_cards, "yellow"),
        ):
            try:
                rows = await fetch(day)
            except Exception as exc:  # noqa: BLE001 — si riprova al prossimo giro
                logger.info("%s per %s non disponibili: %s", market, day, exc)
                continue
            for row in player_picks(rows):
                rec = player_record(row, market, field)
                if rec is not None and rec.source_ref not in known:
                    known.add(rec.source_ref)
                    records.append(rec)
    if records:
        await record_ledger(records)
    return len(records)


# --- risultato esatto ---------------------------------------------------------------------------------


def exact_record(pred: UnifiedPrediction, now: datetime) -> LedgerRecord | None:
    sel = pred.prediction.selection
    key = (sel.id or "").strip() if sel else ""
    if not key or pred.prediction.confidence is None:
        return None
    ev = pred.event
    raw = pred.raw if isinstance(pred.raw, dict) else {}
    return LedgerRecord(
        source_ref=_ref(f"{EXACT_MARKET}:{ev.id}"),
        fixture_id=str(ev.id),
        market=EXACT_MARKET,
        line=None,
        period=None,
        selection=sel.name or key,
        probability=pred.prediction.confidence,
        odds=None,
        model_name=raw.get("model_name"),
        model_version=pred.provider.version,
        decision=None,
        kickoff_at=_aware(ev.start_time),
        published_at=now,
        competition_id=ev.competition.id if ev.competition else None,
        settlement_status="pending",
        source_status=None,
        settled_at=None,
        actual_outcome=None,
        pnl=None,
        payload={"selection_key": key, "probabilities": {p.key: p.value for p in pred.probabilities}},
        source=BOARD_SOURCE,
        rule_version=RULE_VERSION,
        logical_id=pred.id,
        event_name=ev.name or None,
        competition_name=ev.competition.name if ev.competition else None,
    )


async def capture_exact_scores(provider: Any, *, now: datetime | None = None) -> int:
    """Fotografa il risultato esatto delle partite che iniziano entro `CAPTURE_WINDOW` (una volta sola)."""
    now = now or datetime.now(UTC)
    days = sorted({now.astimezone(_ROME).date(), (now + CAPTURE_WINDOW).astimezone(_ROME).date()})
    due: dict[str, Event] = {}
    for day in days:
        for ev in await provider.get_events(date=day.isoformat(), with_predictions=False):
            start = _aware(ev.start_time)
            if start is not None and now < start <= now + CAPTURE_WINDOW:
                due[str(ev.id)] = ev
    if not due:
        return 0
    known = await _known_refs(BOARD_SOURCE, now - timedelta(days=1))
    records: list[LedgerRecord] = []
    for fixture_id in due:
        if _ref(f"{EXACT_MARKET}:{fixture_id}") in known:
            continue
        try:
            preds = await provider.get_match_predictions(fixture_id)
        except Exception as exc:  # noqa: BLE001
            logger.info("risultato esatto di %s non disponibile: %s", fixture_id, exc)
            continue
        pick = next((p for p in preds if p.prediction.type == EXACT_MARKET), None)
        rec = exact_record(pick, now) if pick is not None else None
        if rec is not None:
            records.append(rec)
    if records:
        await record_ledger(records)
    return len(records)


def settle_exact(key: str, event: Event | None) -> tuple[str, str | None] | None:
    """(stato, punteggio finale) oppure None se la partita non e' ancora regolabile."""
    if event is None:
        return None
    status = (event.status or "").strip().upper()
    if status in _VOID:
        return "void", None
    if status not in _FINAL:
        return None
    score = event.score
    if score is None or score.home is None or score.away is None:
        return None
    actual = f"{int(score.home)}-{int(score.away)}"
    return ("won" if key == actual else "lost"), actual


async def settle_exact_scores(provider: Any, *, now: datetime | None = None) -> int:
    now = now or datetime.now(UTC)
    maker = get_sessionmaker()
    if maker is None:
        return 0
    async with maker() as session:
        q = (
            select(PredictionRevision.id, PredictionRevision.kickoff_at, PredictionRevision.payload,
                   EventRow.source_event_id)
            .join(PredictionSettlement, PredictionSettlement.revision_id == PredictionRevision.id)
            .join(EventRow, EventRow.id == PredictionRevision.event_id)
            .where(
                PredictionRevision.source == BOARD_SOURCE,
                PredictionSettlement.status == "pending",
                PredictionRevision.kickoff_at <= now - SETTLE_AFTER,
            )
        )
        pending = (await session.execute(q)).all()
    if not pending:
        return 0
    events: dict[str, Event] = {}
    for day in sorted({_aware(k).astimezone(_ROME).date() for _, k, _, _ in pending if k}):
        try:
            for ev in await provider.get_events(date=day.isoformat(), with_predictions=False):
                events[str(ev.id)] = ev
        except Exception as exc:  # noqa: BLE001
            logger.info("partite del %s non disponibili: %s", day, exc)
    updated = 0
    async with maker() as session:
        for rev_id, kickoff, payload, fixture_id in pending:
            key = str((payload or {}).get("selection_key") or "")
            result = settle_exact(key, events.get(str(fixture_id)))
            if result is None:
                if kickoff and now - _aware(kickoff) > SETTLE_GIVE_UP:
                    result = ("unknown", None)  # mai regolabile: non si riprova all'infinito
                else:
                    continue
            settlement = await session.get(PredictionSettlement, rev_id)
            settlement.status, settlement.actual_outcome = result
            settlement.settled_at = now
            settlement.rule_version = RULE_VERSION
            settlement.updated_at = now
            updated += 1
        await session.commit()
    return updated


async def sync_hit_markets() -> dict[str, int] | None:
    """Un giro completo; ogni passo e' indipendente e un errore non ferma gli altri."""
    provider = get_provider("football")
    if get_sessionmaker() is None or not isinstance(provider, SoccerProvider):
        return None
    out: dict[str, int] = {}
    for name, step in (
        ("players", sync_player_hits),
        ("exact_capture", capture_exact_scores),
        ("exact_settle", settle_exact_scores),
    ):
        try:
            out[name] = await step(provider)
        except Exception:  # noqa: BLE001
            logger.exception("hit markets: %s failed", name)
    if any(out.values()):
        logger.info("hit markets: %s", out)
    return out
