from __future__ import annotations

import math
import re
from datetime import datetime
from typing import Any

from app.domain.models import (
    Competition,
    DecisionInfo,
    Event,
    EventScore,
    LiveState,
    MarketInfo,
    Participant,
    PredictionValue,
    Probability,
    ProviderMetadata,
    Selection,
    UnifiedPrediction,
)
from app.providers import transparency as tx

SPORT = "tennis"
PROVIDER = "tennis-oracle"


def _as_list(payload: Any) -> list[Any]:
    if payload is None:
        return []
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in (
            "items",
            "fixtures",
            "events",
            "matches",
            "data",
            "results",
            "predictions",
            "tournaments",
            "competitions",
        ):
            value = payload.get(key)
            if isinstance(value, list):
                return value
    return []


def _parse_dt(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def _clamp_confidence(value: Any) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number > 1.0:
        number = number / 100.0
    return max(0.0, min(1.0, number))


def _dig(data: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in data and data[key] is not None:
            return data[key]
    return None


def _game_count_from_score_token(token: str) -> int:
    """Games won in a set; tiebreak notation uses a dot (e.g. 7.7 → 7 games)."""
    text = (token or "").strip()
    if not text or text == "-":
        return 0
    head = text.split(".", 1)[0]
    try:
        return int(head)
    except ValueError:
        return 0


def _games_in_set(set_row: dict[str, Any]) -> tuple[int, int, int]:
    g1 = _game_count_from_score_token(str(set_row.get("score_first") or "0"))
    g2 = _game_count_from_score_token(str(set_row.get("score_second") or "0"))
    # Upstream tiebreak rows use dotted tokens (e.g. 6.1 / 7.7); game counts are the integer heads.
    total = g1 + g2
    return g1, g2, total


def _set_winner_from_games(g1: int, g2: int) -> str | None:
    if g1 > g2:
        return "player_1"
    if g2 > g1:
        return "player_2"
    return None


def _parse_final_result_sets(text: str) -> tuple[int, int] | None:
    cleaned = text.replace("–", "-").strip()
    if not cleaned or cleaned == "-":
        return None
    parts = [p.strip() for p in cleaned.split("-") if p.strip()]
    if len(parts) != 2:
        return None
    try:
        return int(parts[0]), int(parts[1])
    except ValueError:
        return None


def _tennis_settlement_from_live(live: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(live, dict):
        return None
    sets_raw = live.get("event_games") or live.get("sets")
    sets_list = [s for s in sets_raw if isinstance(s, dict)] if isinstance(sets_raw, list) else []

    sets_won_p1 = 0
    sets_won_p2 = 0
    total_games = 0
    games_p1 = 0
    games_p2 = 0
    first_set_winner: str | None = None
    first_set_games: int | None = None
    tiebreaks = 0

    for idx, set_row in enumerate(sets_list):
        g1, g2, set_total = _games_in_set(set_row)
        if g1 == 0 and g2 == 0:
            continue
        total_games += set_total
        games_p1 += g1
        games_p2 += g2
        winner = _set_winner_from_games(g1, g2)
        if winner == "player_1":
            sets_won_p1 += 1
        elif winner == "player_2":
            sets_won_p2 += 1
        if idx == 0 and winner:
            first_set_winner = winner
        if idx == 0 and _is_completed_set(g1, g2):
            first_set_games = g1 + g2
        if {g1, g2} == {7, 6}:
            tiebreaks += 1

    final = live.get("final_result")
    if isinstance(final, str):
        parsed = _parse_final_result_sets(final)
        if parsed is not None:
            sets_won_p1, sets_won_p2 = parsed

    if sets_won_p1 == 0 and sets_won_p2 == 0 and total_games == 0 and not first_set_winner:
        return None

    return {
        "sets_won_player_1": sets_won_p1,
        "sets_won_player_2": sets_won_p2,
        "total_games": total_games if total_games > 0 else None,
        "games_player_1": games_p1 if total_games > 0 else None,
        "games_player_2": games_p2 if total_games > 0 else None,
        "first_set_winner": first_set_winner,
        # Game del 1 set (solo set concluso) e set chiusi 7-6, per i mercati
        # first_set_games e tiebreak_in_match.
        "first_set_games": first_set_games,
        "tiebreaks": tiebreaks,
    }


def _is_completed_set(g1: int, g2: int) -> bool:
    high, low = max(g1, g2), min(g1, g2)
    return (high == 6 and low <= 4) or (high == 7 and low in (5, 6))


def _parse_ou_line(selection_name: str) -> tuple[str | None, float | None]:
    text = selection_name.strip().lower()
    if text.startswith("over"):
        rest = text[4:].strip()
        try:
            return "over", float(rest)
        except ValueError:
            return "over", None
    if text.startswith("under"):
        rest = text[5:].strip()
        try:
            return "under", float(rest)
        except ValueError:
            return "under", None
    return None, None


def _parse_handicap(selection_name: str) -> float | None:
    """Handicap con segno in coda al nome ("Sinner J. -3.5" -> -3.5)."""
    tail = (selection_name or "").strip().rsplit(" ", 1)[-1]
    if not tail or tail[0] not in "+-":
        return None
    try:
        return float(tail)
    except ValueError:
        return None


def _settle_tennis_market(
    market: str,
    selection: Selection,
    settlement: dict[str, Any] | None,
) -> bool | None:
    if not settlement:
        return None
    sel_id = (selection.id or "").lower()
    sel_name = selection.name or ""

    if market in {"match_winner", "h2h"}:
        s1 = settlement.get("sets_won_player_1")
        s2 = settlement.get("sets_won_player_2")
        if s1 is None or s2 is None:
            return None
        if sel_id in {"player_1", "home", "1"} or sel_name.lower() in {"first player", "player 1"}:
            return int(s1) > int(s2)
        if sel_id in {"player_2", "away", "2"} or sel_name.lower() in {"second player", "player 2"}:
            return int(s2) > int(s1)
        return None

    if market == "first_set_winner":
        actual = settlement.get("first_set_winner")
        if not actual:
            return None
        if sel_id in {"player_1", "home", "1"} or sel_name.lower() in {"first player", "player 1"}:
            return actual == "player_1"
        if sel_id in {"player_2", "away", "2"} or sel_name.lower() in {"second player", "player 2"}:
            return actual == "player_2"
        return None

    if market == "number_of_sets":
        s1 = settlement.get("sets_won_player_1")
        s2 = settlement.get("sets_won_player_2")
        if s1 is None or s2 is None:
            return None
        played = int(s1) + int(s2)
        # Linea 2.5: best-of-3. Senza un vincitore a 2 set (ritiro, match sospeso) non si regola.
        if max(int(s1), int(s2)) < 2 or played not in {2, 3}:
            return None
        if sel_id == "sets_2":
            return played == 2
        if sel_id == "sets_3":
            return played == 3
        return None

    if market == "tiebreak_in_match":
        s1 = settlement.get("sets_won_player_1")
        s2 = settlement.get("sets_won_player_2")
        tiebreaks = settlement.get("tiebreaks")
        # Solo a match concluso (best-of-3): con un ritiro il "No" non e' regolabile.
        if s1 is None or s2 is None or tiebreaks is None or max(int(s1), int(s2)) < 2:
            return None
        if sel_id == "tiebreak_yes":
            return int(tiebreaks) > 0
        if sel_id == "tiebreak_no":
            return int(tiebreaks) == 0
        return None

    if market == "first_set_games":
        games = settlement.get("first_set_games")
        direction, line = _parse_ou_line(sel_name)
        if games is None or direction is None or line is None:
            return None
        return float(games) > line if direction == "over" else float(games) < line

    if market == "handicap_games":
        g1 = settlement.get("games_player_1")
        g2 = settlement.get("games_player_2")
        handicap = _parse_handicap(sel_name)
        if g1 is None or g2 is None or handicap is None:
            return None
        if sel_id == "player_1":
            return float(g1) + handicap > float(g2)
        if sel_id == "player_2":
            return float(g2) + handicap > float(g1)
        return None

    if market in {"over_under_games", "total_games"}:
        total = settlement.get("total_games")
        if total is None:
            return None
        direction, line = _parse_ou_line(sel_name)
        if direction is None or line is None:
            return None
        if direction == "over":
            return float(total) > line
        if direction == "under":
            return float(total) < line
        return None

    return None


def map_competition(raw: dict[str, Any]) -> Competition:
    return Competition(
        id=str(
            _dig(raw, "tournament_key", "id", "tournament_id", "competition_id", "slug") or ""
        )
        or None,
        name=str(
            _dig(raw, "tournament_name", "name", "tournament", "competition") or "Unknown"
        ),
    )


def map_markets_from_predictions(predictions: list[UnifiedPrediction]) -> list[MarketInfo]:
    seen: set[str] = set()
    out: list[MarketInfo] = []
    for pred in predictions:
        key = pred.prediction.type
        if key in seen:
            continue
        seen.add(key)
        out.append(MarketInfo(key=key, name=key, sport=SPORT, provider=PROVIDER))
    return out


def _participants(raw: dict[str, Any]) -> list[Participant]:
    p1_name = _dig(raw, "event_first_player", "player_1", "player1")
    p2_name = _dig(raw, "event_second_player", "player_2", "player2")
    p1_id = _dig(raw, "first_player_key", "player_1_key")
    p2_id = _dig(raw, "second_player_key", "player_2_key")
    out: list[Participant] = []
    if isinstance(p1_name, dict):
        out.append(
            Participant(
                id=str(_dig(p1_name, "id", "player_id") or "") or None,
                name=str(_dig(p1_name, "name", "player_name") or "Player 1"),
                role="player_1",
            )
        )
    elif p1_name:
        out.append(
            Participant(
                id=str(p1_id) if p1_id is not None else None,
                name=str(p1_name),
                role="player_1",
            )
        )
    if isinstance(p2_name, dict):
        out.append(
            Participant(
                id=str(_dig(p2_name, "id", "player_id") or "") or None,
                name=str(_dig(p2_name, "name", "player_name") or "Player 2"),
                role="player_2",
            )
        )
    elif p2_name:
        out.append(
            Participant(
                id=str(p2_id) if p2_id is not None else None,
                name=str(p2_name),
                role="player_2",
            )
        )
    return out


def _live_state(raw: dict[str, Any], live: Any) -> LiveState | None:
    """Live snapshot for a match the provider flags as in progress (`event_live` == 1)."""
    flag = str(_dig(raw, "event_live") or "").strip().lower()
    if flag not in {"1", "true", "yes"}:
        return None
    live = live if isinstance(live, dict) else {}
    sets: list[list[int]] = []
    for row in live.get("sets") or []:
        if isinstance(row, dict):
            g1, g2, _ = _games_in_set(row)
            sets.append([g1, g2])
    game = live.get("current_game")
    game = game.strip() if isinstance(game, str) and game.strip() not in {"", "-", "0 - 0"} else None
    server_raw = str(live.get("server") or "").strip().lower()
    server = "home" if server_raw in {"first player", "player_1", "1"} else (
        "away" if server_raw in {"second player", "player_2", "2"} else None)
    detail = _dig(raw, "event_status", "status")
    return LiveState(sets=sets, current_game=game, server=server,
                     status_detail=str(detail).strip() if detail else None)


def map_event(raw: dict[str, Any]) -> Event:
    event_id = str(_dig(raw, "event_key", "id", "event_id", "fixture_id", "match_id") or "")
    participants = _participants(raw)
    name = str(_dig(raw, "name", "match_name", "title") or "")
    if not name and len(participants) >= 2:
        name = f"{participants[0].name} vs {participants[1].name}"

    competition = None
    if _dig(raw, "tournament_name") or _dig(raw, "tournament_key"):
        competition = Competition(
            id=str(_dig(raw, "tournament_key") or "") or None,
            name=str(_dig(raw, "tournament_name") or "Unknown"),
        )
    else:
        tournament = _dig(raw, "tournament", "competition")
        if isinstance(tournament, dict):
            competition = map_competition(tournament)
        elif isinstance(tournament, str):
            competition = Competition(name=tournament)

    # D05: Tennis event_date + event_time have no confirmed upstream timezone.
    # Keep start_time only when the source string carries an explicit offset/Z.
    # Do not invent Europe/Rome or UTC for bare local clock times.
    start = _parse_dt(_dig(raw, "start_time", "scheduled_at", "datetime", "start"))
    if start is not None and start.tzinfo is None:
        start = None

    calendar_date = None
    raw_date = _dig(raw, "event_date", "date")
    if isinstance(raw_date, str) and len(raw_date) >= 10:
        calendar_date = raw_date[:10]

    local_time = None
    raw_time = _dig(raw, "event_time")
    if isinstance(raw_time, str) and len(raw_time) >= 5 and raw_time[2] == ":":
        local_time = raw_time[:5]

    score_obj = None
    actual_totals: dict[str, Any] | None = None
    live = _dig(raw, "live_score", "score")
    settlement = _tennis_settlement_from_live(live) if isinstance(live, dict) else None
    if settlement:
        actual_totals = {k: v for k, v in settlement.items() if v is not None}

    if isinstance(live, dict):
        final = live.get("final_result")
        display: str | None = None
        home_sets: int | None = None
        away_sets: int | None = None
        if isinstance(final, str) and final.strip() and final.strip() != "-":
            display = final.strip()
            parsed = _parse_final_result_sets(display)
            if parsed is not None:
                home_sets, away_sets = parsed
        elif settlement:
            home_sets = settlement.get("sets_won_player_1")
            away_sets = settlement.get("sets_won_player_2")
            if home_sets is not None and away_sets is not None:
                display = f"{home_sets} - {away_sets}"
        if display or home_sets is not None or away_sets is not None:
            score_obj = EventScore(home=home_sets, away=away_sets, display=display)
    elif isinstance(live, str) and live.strip() and live.strip() != "-":
        display = live.strip()
        parsed = _parse_final_result_sets(display)
        if parsed is not None:
            score_obj = EventScore(home=parsed[0], away=parsed[1], display=display)
        else:
            score_obj = EventScore(display=display)

    live_state = _live_state(raw, live)
    status = str(_dig(raw, "event_status", "status", "match_lifecycle_status") or "") or None
    if live_state is not None:
        status = "live"  # the provider says "Set 2": the app only needs to know it is in progress

    # The engine sets `prediction_warning` (e.g. missing_persisted_prediction) on a row
    # it returns without the match-winner prediction: pass its code on as the reason.
    unavailable = []
    prediction_warning = tx.clean_text(raw.get("prediction_warning"))
    if prediction_warning and not isinstance(raw.get("prediction"), dict):
        unavailable = tx.unavailable_markets(["match_winner"], default_reason=prediction_warning)

    return Event(
        id=event_id or name or "unknown",
        name=name or "Unknown match",
        competition=competition,
        start_time=start,
        calendar_date=calendar_date,
        local_time=local_time,
        participants=participants,
        status=status,
        score=score_obj,
        live=live_state,
        actual_totals=actual_totals,
        unavailable_markets=unavailable,
    )


def _player_selection(raw_event: dict[str, Any], winner_label: str | None) -> Selection:
    participants = _participants(raw_event)
    p1 = participants[0] if participants else Participant(name="Player 1", role="player_1")
    p2 = participants[1] if len(participants) > 1 else Participant(name="Player 2", role="player_2")
    label = (winner_label or "").strip().lower()
    if label in {"first player", "player_1", "player1", "home", "1"}:
        return Selection(id="player_1", name=p1.name)
    if label in {"second player", "player_2", "player2", "away", "2"}:
        return Selection(id="player_2", name=p2.name)
    if winner_label:
        return Selection(name=str(winner_label))
    return Selection(name="Unknown")


def _event_in_play(event: Event) -> bool:
    """True while the provider still has the match on court."""
    if event.live is not None and event.live.is_live:
        return True
    return (event.status or "").strip().lower() == "live"


def _locked_total_line(
    direction: str | None, line: float | None, total: float | None
) -> bool | None:
    """Over already past the line is won; Under past the line is lost. Otherwise open."""
    if direction not in {"over", "under"} or line is None or total is None:
        return None
    if float(total) > line:
        return direction == "over"
    return None


# Same cut as Tennis Oracle `classify_single_bet_value` (2% over void odds).
# `/next-fixtures/predictions` does not send value_decision: PLAY / BORDERLINE /
# NO BET are recovered here. Since 2026-11-04 the engine decides on a probability
# shrunk toward the market (`blend_with_market`): its `void_odds` already include
# that shrink, so they are always preferred to 1 / the raw model probability.
_MIN_EDGE_PERCENT = 2.0


def _positive_odd(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number) or number <= 1.0:
        return None
    return number


def _classify_value_decision(market_odds: Any, void_odds: Any) -> DecisionInfo | None:
    odds = _positive_odd(market_odds)
    void = _positive_odd(void_odds)
    if odds is None or void is None:
        return None
    play_threshold = void * (1.0 + _MIN_EDGE_PERCENT / 100.0)
    if odds >= play_threshold:
        code = "PLAY"
    elif odds < void:
        code = "NO BET"
    else:
        code = "BORDERLINE"
    return DecisionInfo(code=code)


def _decision_from_label(value: Any) -> DecisionInfo | None:
    if not isinstance(value, str) or not value.strip():
        return None
    return DecisionInfo(code=value.strip())


def _winner_model_probability(prediction: dict[str, Any]) -> float | None:
    """Probability the model assigns to the player it picked, not to player 1."""
    try:
        p1 = float(prediction.get("prob_player_1_win"))
    except (TypeError, ValueError):
        return None
    if not math.isfinite(p1) or p1 <= 0.0 or p1 >= 1.0:
        return None
    label = str(prediction.get("predicted_winner") or "").strip().lower()
    if label in {"first player", "player_1", "player1", "home", "1"}:
        return p1
    if label in {"second player", "player_2", "player2", "away", "2"}:
        return 1.0 - p1
    return None


def _decide(
    label: Any, market_odds: Any, engine_void_odds: Any, raw_probability: float | None
) -> tuple[DecisionInfo | None, str | None]:
    """Decision and what it rests on (`Provenance.decision_basis`).

    Order: the engine's own label, then the engine's break-even odds, then, only
    when the engine sent neither, 1 / the raw model probability."""
    labelled = _decision_from_label(label)
    if labelled is not None:
        return labelled, tx.DECISION_BASIS_PROVIDER
    if engine_void_odds is not None:
        decision = _classify_value_decision(market_odds, engine_void_odds)
        return decision, tx.DECISION_BASIS_PROVIDER_VOID_ODDS if decision else None
    void = (1.0 / raw_probability) if raw_probability else None
    decision = _classify_value_decision(market_odds, void)
    return decision, tx.DECISION_BASIS_RAW_PROBABILITY if decision else None


def _first_present(*values: Any) -> Any:
    return next((value for value in values if value is not None), None)


def _match_winner_decision(
    raw: dict[str, Any], prediction: dict[str, Any]
) -> tuple[DecisionInfo | None, str | None]:
    return _decide(
        raw.get("value_decision") or prediction.get("value_decision"),
        prediction.get("predicted_winner_odds"),
        _first_present(prediction.get("void_odds"), raw.get("void_odds")),
        _winner_model_probability(prediction),
    )


# Tennis-Oracle serve anche le varianti "non utili" (sul test non battono il bookmaker) e le segna nel
# model_name: "<modello>/<variante> · indicativo (non batte il bookmaker)".
_INDICATIVE_MARKER = "indicativo"
_INDICATIVE_REASON = "Indicativo: sul test il modello non batte il bookmaker"


def _split_indicative(model_name: str | None) -> tuple[str | None, bool]:
    """Nome del modello senza il segno e se la previsione e' indicativa."""
    if not model_name:
        return model_name, False
    head, sep, tail = model_name.partition(" · ")
    if sep and _INDICATIVE_MARKER in tail.lower():
        return head.strip() or None, True
    return model_name, False


def _mark_indicative(decision: DecisionInfo | None) -> DecisionInfo:
    base = decision or DecisionInfo()
    return base.model_copy(update={"indicative": True, "reason": base.reason or _INDICATIVE_REASON})


def _extra_market_decision(
    market_payload: dict[str, Any],
) -> tuple[DecisionInfo | None, str | None]:
    try:
        probability = float(market_payload.get("probability"))
    except (TypeError, ValueError):
        probability = 0.0
    return _decide(
        market_payload.get("value_decision"),
        market_payload.get("odds"),
        market_payload.get("void_odds"),
        probability if probability > 0.0 else None,
    )


def _quality_gap(quality: Any) -> str | None:
    """Gap the engine declares in `prediction.data_quality` ({"status": sufficient |
    limited | insufficient, "reasons": [...]}): its first reason code, None when the
    status is sufficient or the report is missing."""
    if not isinstance(quality, dict):
        return None
    status = str(quality.get("status") or "").strip().lower()
    if status not in {"limited", "insufficient"}:
        return None
    reasons = quality.get("reasons")
    first = tx.clean_text(reasons[0]) if isinstance(reasons, list) and reasons else None
    return first or f"data_quality_{status}"


def map_match_winner(raw: dict[str, Any], event: Event) -> UnifiedPrediction | None:
    prediction = raw.get("prediction")
    if not isinstance(prediction, dict):
        return None
    p1 = _clamp_confidence(prediction.get("prob_player_1_win"))
    conf = _clamp_confidence(prediction.get("confidence")) or (
        max(p1, 1 - p1) if p1 is not None else None
    )
    selection = _player_selection(raw, prediction.get("predicted_winner"))
    probabilities: list[Probability] = []
    if p1 is not None and len(event.participants) >= 2:
        probabilities = [
            Probability(key="player_1", label=event.participants[0].name, value=p1),
            Probability(key="player_2", label=event.participants[1].name, value=1 - p1),
        ]
    if _event_in_play(event):
        correct: bool | None = None
    else:
        correct_raw = prediction.get("is_correct")
        if correct_raw is True:
            correct = True
        elif correct_raw is False:
            correct = False
        else:
            live = _dig(raw, "live_score", "score")
            settlement = _tennis_settlement_from_live(live) if isinstance(live, dict) else None
            correct = _settle_tennis_market("match_winner", selection, settlement)

    generated_at = tx.parse_timestamp(prediction.get("predicted_at"))
    model_version = tx.clean_text(prediction.get("model_version"))
    model_name = tx.clean_text(prediction.get("model_name"))
    decision, decision_basis = _match_winner_decision(raw, prediction)
    decision_source, decision_anomalies = tx.decision_provenance(decision_basis)
    features_available = prediction.get("features_available")
    quality = prediction.get("data_quality")
    limited_reason = (
        "features_unavailable" if features_available is False else _quality_gap(quality)
    )
    anomalies = tx.merge_anomalies(
        tx.probability_anomalies(prediction.get("prob_player_1_win"), conf),
        tx.engine_warnings(prediction.get("warnings"), raw.get("prediction_warning")),
        decision_anomalies,
        ["features_unavailable"] if features_available is False else [],
        ["naive_datetime"] if generated_at is not None and generated_at.tzinfo is None else [],
    )
    if not isinstance(quality, dict):
        quality = {
            "features_available": features_available,
            "warnings": prediction.get("warnings") or [],
        }

    return UnifiedPrediction(
        id=f"tennis_{event.id}_match_winner",
        sport=SPORT,
        event=event,
        prediction=PredictionValue(
            type="match_winner",
            selection=selection,
            confidence=conf,
        ),
        probabilities=probabilities,
        provider=ProviderMetadata(
            name=PROVIDER,
            version=model_version,
        ),
        oracle_score=None,
        generated_at=generated_at,
        correct=correct,
        decision=decision,
        model=tx.model_info(model_name, model_version),
        availability=tx.availability(conf, limited_reason=limited_reason),
        data_freshness=tx.data_freshness(
            predicted_at=generated_at,
            event_data_updated_at=tx.parse_timestamp(raw.get("imported_at")),
            live_updated_at=tx.parse_timestamp(raw.get("live_score_updated_at")),
            odds_captured_at=tx.parse_timestamp(
                prediction.get("odds_captured_at") or raw.get("odds_captured_at")
            ),
        ),
        provenance=tx.provenance(
            PROVIDER,
            source=tx.clean_text(raw.get("source")) or "api-tennis",
            data_quality=quality if isinstance(quality, dict) else None,
            decision_source=decision_source,
            decision_basis=decision_basis,
        ),
        anomalies=anomalies,
        raw=prediction,
    )


def _as_float(value: Any) -> float | None:
    if isinstance(value, bool) or value in (None, ""):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and abs(number) != float("inf") else None


def _signed_line(value: float) -> str:
    return f"{value:+g}"


def _two_sided_market(
    raw_event: dict[str, Any], market: str, selection_raw: str
) -> tuple[Selection, Selection] | None:
    """(lato scelto, lato opposto) per i mercati a due esiti con linea. None = formato sconosciuto."""
    text = selection_raw.strip()
    lowered = text.lower()

    if market == "number_of_sets":
        match = re.match(r"^([23])\s*sets?$", lowered)
        if not match:
            return None
        chosen = match.group(1)
        other = "3" if chosen == "2" else "2"
        return (
            Selection(id=f"sets_{chosen}", name=f"{chosen} set"),
            Selection(id=f"sets_{other}", name=f"{other} set"),
        )

    if market == "handicap_games":
        match = re.match(r"^(first|second) player\s*([+-]\s*\d+(?:\.\d+)?)$", lowered)
        if not match:
            return None
        value = float(match.group(2).replace(" ", ""))
        participants = _participants(raw_event)
        names = {
            "player_1": participants[0].name if participants else "Player 1",
            "player_2": participants[1].name if len(participants) > 1 else "Player 2",
        }
        chosen_id = "player_1" if match.group(1) == "first" else "player_2"
        other_id = "player_2" if chosen_id == "player_1" else "player_1"
        return (
            Selection(id=chosen_id, name=f"{names[chosen_id]} {_signed_line(value)}"),
            Selection(id=other_id, name=f"{names[other_id]} {_signed_line(-value)}"),
        )

    if market == "tiebreak_in_match":
        match = re.match(r"^tie-?break\s+(yes|no)$", lowered)
        if not match:
            return None
        yes = Selection(id="tiebreak_yes", name="Tie-break Sì")
        no = Selection(id="tiebreak_no", name="Tie-break No")
        return (yes, no) if match.group(1) == "yes" else (no, yes)

    if market in {"over_under_games", "total_games", "first_set_games"}:
        direction, value = _parse_ou_line(text)
        if direction is None or value is None:
            return None
        opposite = "under" if direction == "over" else "over"
        return (
            Selection(id=direction, name=f"{direction.title()} {value:g}"),
            Selection(id=opposite, name=f"{opposite.title()} {value:g}"),
        )
    return None


def _ordered_sides(
    market: str, *sides: tuple[Selection, float]
) -> list[tuple[Selection, float]]:
    """Ordine stabile: 2 set prima di 3, giocatore 1 prima del 2, Over prima di Under."""
    order = {
        "sets_2": 0, "sets_3": 1, "player_1": 0, "player_2": 1, "over": 0, "under": 1,
        "tiebreak_yes": 0, "tiebreak_no": 1,
    }
    return sorted(sides, key=lambda pair: order.get(pair[0].id or "", 9))


def map_extra_market(
    raw_event: dict[str, Any],
    market_payload: dict[str, Any],
    event: Event,
) -> UnifiedPrediction:
    market = str(market_payload.get("market") or "unknown")
    selection_raw = market_payload.get("selection")
    confidence = _clamp_confidence(market_payload.get("probability"))
    line = _as_float(market_payload.get("line"))
    selection: Selection | None = None
    probabilities: list[Probability] = []

    if isinstance(selection_raw, str):
        sides = _two_sided_market(raw_event, market, selection_raw)
        if sides is not None:
            selection, other = sides
            if confidence is not None:
                probabilities = [
                    Probability(key=sel.id or "sel", label=sel.name, value=value)
                    for sel, value in _ordered_sides(
                        market, (selection, confidence), (other, round(1.0 - confidence, 10))
                    )
                ]

    if selection is None:
        if isinstance(selection_raw, str) and selection_raw.lower() in {
            "first player",
            "second player",
        }:
            selection = _player_selection(raw_event, selection_raw)
        elif isinstance(selection_raw, str):
            selection = Selection(name=selection_raw)
        elif isinstance(selection_raw, dict):
            selection = Selection(
                id=str(selection_raw.get("id") or "") or None,
                name=str(selection_raw.get("name") or selection_raw.get("label") or "Unknown"),
            )
        else:
            selection = Selection(name="Unknown")
        if confidence is not None:
            probabilities = [
                Probability(key=selection.id or "sel", label=selection.name, value=confidence)
            ]
    live = _dig(raw_event, "live_score", "score")
    settlement = _tennis_settlement_from_live(live) if isinstance(live, dict) else None
    if settlement is None and event.actual_totals:
        settlement = event.actual_totals
    if _event_in_play(event):
        if market in {"over_under_games", "total_games"} and settlement is not None:
            direction, line = _parse_ou_line(selection.name or "")
            correct: bool | None = _locked_total_line(
                direction, line, settlement.get("total_games")
            )
        else:
            correct = None
    else:
        correct = _settle_tennis_market(market, selection, settlement)

    generated_at = tx.parse_timestamp(market_payload.get("published_at"))
    model_version = tx.clean_text(market_payload.get("model_version"))
    model_name, indicative = _split_indicative(tx.clean_text(market_payload.get("model_name")))
    decision, decision_basis = _extra_market_decision(market_payload)
    if indicative:
        decision = _mark_indicative(decision)
    decision_source, decision_anomalies = tx.decision_provenance(decision_basis)
    anomalies = tx.merge_anomalies(
        tx.probability_anomalies(market_payload.get("probability"), confidence),
        tx.engine_warnings(market_payload.get("warnings")),
        decision_anomalies,
        ["naive_datetime"] if generated_at is not None and generated_at.tzinfo is None else [],
    )

    return UnifiedPrediction(
        id=_extra_market_id(event.id, market, market_payload.get("line")),
        sport=SPORT,
        event=event,
        prediction=PredictionValue(
            type=market, selection=selection, confidence=confidence, line=line
        ),
        probabilities=probabilities,
        provider=ProviderMetadata(
            name=PROVIDER,
            version=model_version,
        ),
        oracle_score=None,
        generated_at=generated_at,
        correct=correct,
        decision=decision,
        model=tx.model_info(model_name, model_version),
        availability=tx.availability(confidence),
        data_freshness=tx.data_freshness(
            predicted_at=generated_at,
            event_data_updated_at=tx.parse_timestamp(raw_event.get("imported_at")),
            live_updated_at=tx.parse_timestamp(raw_event.get("live_score_updated_at")),
        ),
        provenance=tx.provenance(
            PROVIDER,
            source=tx.clean_text(raw_event.get("source")) or "api-tennis",
            decision_source=decision_source,
            decision_basis=decision_basis,
        ),
        anomalies=anomalies,
        raw=market_payload,
    )


def map_predictions_payload(payload: Any) -> list[UnifiedPrediction]:
    predictions: list[UnifiedPrediction] = []
    for raw in _as_list(payload):
        if not isinstance(raw, dict):
            continue
        event = map_event(raw)
        match_winner = map_match_winner(raw, event)
        if match_winner:
            predictions.append(match_winner)
        extras = raw.get("extra_markets")
        if isinstance(extras, list):
            for item in extras:
                if isinstance(item, dict):
                    predictions.append(map_extra_market(raw, item, event))
        # legacy synthetic shape
        nested = raw.get("predictions")
        if isinstance(nested, list):
            for item in nested:
                if isinstance(item, dict):
                    market = str(item.get("market") or "match_winner")
                    if market == "match_winner" and match_winner:
                        continue
                    predictions.append(map_extra_market(raw, {**item, "market": market}, event))
    return predictions


def map_events(payload: Any) -> list[Event]:
    events: list[Event] = []
    seen: set[str] = set()
    for raw in _as_list(payload):
        if not isinstance(raw, dict):
            continue
        event = map_event(raw)
        if event.id in seen:
            continue
        seen.add(event.id)
        events.append(event)
    return events


def map_competitions_from_events(events: list[Event]) -> list[Competition]:
    seen: set[str] = set()
    out: list[Competition] = []
    for event in events:
        if not event.competition:
            continue
        key = event.competition.id or event.competition.name
        if key in seen:
            continue
        seen.add(key)
        out.append(event.competition)
    return out


def _extra_market_id(event_id: str, market: str, line: Any) -> str:
    """Id unico per (partita, mercato, linea): Tennis-Oracle pubblica piu' linee dello stesso mercato
    (Over/Under 20.5/21.5/22.5, handicap game -4.5..+4.5). Senza linea l'id resta quello di prima."""
    base = f"tennis_{event_id}_{market}"
    if line is None or line == "":
        return base
    try:
        return f"{base}@{float(line):g}"
    except (TypeError, ValueError):
        return f"{base}@{line}"


def parse_prediction_id(prediction_id: str) -> tuple[str, str] | None:
    if not prediction_id.startswith("tennis_"):
        return None
    rest = prediction_id[len("tennis_") :].split("@", 1)[0]
    parts = rest.split("_")
    if len(parts) < 2:
        return None
    return parts[0], "_".join(parts[1:])
