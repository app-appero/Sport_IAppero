from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from app.domain.leagues import real_league_name, soccer_league_name
from app.domain.models import (
    Competition,
    DecisionInfo,
    Event,
    EventScore,
    LiveState,
    MarketInfo,
    Participant,
    PredictionValue,
    PricingInfo,
    Probability,
    ProviderMetadata,
    Selection,
    UnifiedPrediction,
)
from app.providers import transparency as tx

SPORT = "football"
PROVIDER = "soccer-oracle"

# API-Sports short codes. "live" from /dashboard/day is a phase, not a status:
# a not-started match inside the kickoff window is phase=live with status NS,
# and must not wear the LIVE badge.
_LIVE_STATUSES = {"1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT"}
_FINAL_STATUSES = {"FT", "AET", "PEN", "ABD", "CANC", "PST", "WO", "AWD"}

# The engine's `h2h` and `dc` models are binary (`direct_market_expert`:
# `h2h` = home_win, `dc` = home_or_draw). Their `prediction` is 1 or 0 and their
# `probability` is P(class 1), as for the line markets. Class 0 is "Not Home"
# (draw or away, the X2 bet) for `h2h` and "Away" (the 2 bet) for `dc`.
# The 3-way picks the BFF builds from a `1x2` board use the string codes
# home/draw/away and 1X/X2/12 instead, so they never collide with class 0.
H2H_LABELS = {
    1: ("home", "Home"),
    0: ("not_home", "X2"),
    2: ("away", "Away"),
    "1": ("home", "Home"),
    "0": ("not_home", "X2"),
    "2": ("away", "Away"),
    "home": ("home", "Home"),
    "draw": ("draw", "Pareggio"),
    "away": ("away", "Away"),
    "X": ("draw", "Pareggio"),
    "x": ("draw", "Pareggio"),
}
_BINARY_CLASS_ZERO = (0, "0")

# Line markets whose engine signal is off: the model shows the odds of both
# sides but recommends neither, so there is no pick to badge, settle or count.
NO_PICK_ID = "no_pick"
NO_PICK_NAME = "Nessuna scelta"


def _as_list(payload: Any) -> list[Any]:
    if payload is None:
        return []
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in (
            "rows",
            "items",
            "matches",
            "fixtures",
            "events",
            "data",
            "results",
            "predictions",
            "markets",
            "competitions",
            "leagues",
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
        text = value.replace("Z", "+00:00")
        # "10:15 UTC" alone is not a datetime; ignore
        try:
            return datetime.fromisoformat(text)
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


def map_competition(raw: dict[str, Any]) -> Competition:
    return Competition(
        id=str(_dig(raw, "id", "competition_id", "league_id", "slug") or "") or None,
        name=str(_dig(raw, "name", "competition", "league", "league_name") or "Unknown"),
    )


def map_markets(payload: Any) -> list[MarketInfo]:
    items: list[MarketInfo] = []
    raw_list: list[Any]
    if isinstance(payload, dict) and isinstance(payload.get("markets"), list):
        raw_list = payload["markets"]
    else:
        raw_list = _as_list(payload)
    for raw in raw_list:
        if isinstance(raw, str):
            items.append(MarketInfo(key=raw, name=raw, sport=SPORT, provider=PROVIDER))
            continue
        if not isinstance(raw, dict):
            continue
        key = str(_dig(raw, "key", "id", "market", "slug", "code") or "")
        name = str(_dig(raw, "name", "label", "title") or key)
        if not key:
            continue
        items.append(MarketInfo(key=key, name=name, sport=SPORT, provider=PROVIDER))
    return items


def _participants(raw: dict[str, Any]) -> list[Participant]:
    home = _dig(raw, "home", "home_team", "team_home")
    away = _dig(raw, "away", "away_team", "team_away")
    out: list[Participant] = []
    if isinstance(home, dict):
        out.append(
            Participant(
                id=str(_dig(home, "id", "team_id") or "") or None,
                name=str(_dig(home, "name", "team_name") or "Home"),
                role="home",
            )
        )
    elif isinstance(home, str):
        out.append(Participant(name=home, role="home"))
    if isinstance(away, dict):
        out.append(
            Participant(
                id=str(_dig(away, "id", "team_id") or "") or None,
                name=str(_dig(away, "name", "team_name") or "Away"),
                role="away",
            )
        )
    elif isinstance(away, str):
        out.append(Participant(name=away, role="away"))
    return out


def _stat_count(value: Any) -> int | None:
    """Card and corner counts. Accepts 2, 2.0 and "2"; never treats a blank as zero."""
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _as_int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _live_clock(
    status: str | None, elapsed: Any, extra: Any
) -> tuple[int | None, str | None]:
    """Minute for the badge, or a short label when the minute would lie (break, stoppage)."""
    code = (status or "").strip().upper()
    if code == "HT":
        return None, "Intervallo"
    if code == "P":
        return None, "Rigori"
    if code == "BT":
        return None, "Pausa"
    if code == "INT":
        return None, "Sospesa"
    minute = _as_int(elapsed)
    added = _as_int(extra)
    if minute is not None and minute > 0 and added is not None and added > 0:
        return None, f"{minute}+{added}'"
    if minute is not None and minute > 0:
        return minute, None
    return None, None


def _status_code(value: Any) -> str:
    return str(value or "").strip().upper()


def attach_live_row(row: dict[str, Any], snapshot: dict[str, Any] | None) -> dict[str, Any]:
    """Mark a day row in play and, when a live snapshot exists, refresh score and minute.

    A snapshot from `/live/fixtures` wins over the day row: that feed is the
    polling dataset. A day-row status of 1H/2H/HT still counts when the snapshot
    is missing, so a match the provider already flagged is not settled as final.
    `phase=live` alone does not: Soccer Oracle infers it from the kickoff clock.
    """
    row_status = _status_code(row.get("status"))
    snap_status = _status_code((snapshot or {}).get("status"))
    effective = snap_status or row_status
    if effective in _FINAL_STATUSES:
        return row
    in_play = snapshot is not None or row_status in _LIVE_STATUSES
    if not in_play:
        return row

    minute, detail = _live_clock(
        effective,
        (snapshot or {}).get("elapsed_minute"),
        (snapshot or {}).get("elapsed_extra"),
    )
    updated = dict(row)
    updated["_live"] = {"minute": minute, "status_detail": detail}
    if snapshot is not None:
        # When the engine polled this live state (`/live/fixtures` rows[].captured_at).
        updated["_live"]["captured_at"] = snapshot.get("captured_at")
        home = _as_int(snapshot.get("home_goals"))
        away = _as_int(snapshot.get("away_goals"))
        if home is not None and away is not None:
            updated["score"] = {"home": home, "away": away}
        cards = _as_int(snapshot.get("_cards"))
        corners = _as_int(snapshot.get("_corners"))
        if cards is not None or corners is not None:
            totals = dict(updated.get("actual_totals") or {})
            if cards is not None:
                totals["cards"] = cards
            if corners is not None:
                totals["corners"] = corners
            updated["actual_totals"] = totals
    return updated


def totals_from_live_statistics(payload: Any) -> tuple[int | None, int | None]:
    """Yellow+red and corners from `/live/fixtures/{id}/statistics`.

    None when that stat was not in the payload, so a missing feed is not
    treated as zero. The card total is the same sum the finished match uses.
    """
    rows: list[Any] = []
    if isinstance(payload, dict) and isinstance(payload.get("rows"), list):
        rows = payload["rows"]
    elif isinstance(payload, list):
        rows = payload
    cards = 0
    corners = 0
    saw_cards = False
    saw_corners = False
    for row in rows:
        if not isinstance(row, dict):
            continue
        stats = row.get("stats")
        if not isinstance(stats, list):
            continue
        for entry in stats:
            if not isinstance(entry, dict):
                continue
            kind = str(entry.get("type") or "").strip().lower()
            value = _stat_count(entry.get("value"))
            if value is None:
                continue
            if kind in {"yellow cards", "red cards"}:
                cards += value
                saw_cards = True
            elif kind == "corner kicks":
                corners += value
                saw_corners = True
    return (cards if saw_cards else None, corners if saw_corners else None)


def index_live_fixtures(payload: Any) -> dict[str, dict[str, Any]]:
    rows: list[Any]
    if isinstance(payload, dict):
        raw_rows = payload.get("rows")
        rows = raw_rows if isinstance(raw_rows, list) else []
    elif isinstance(payload, list):
        rows = payload
    else:
        rows = []
    indexed: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict) or row.get("fixture_id") is None:
            continue
        indexed[str(row["fixture_id"])] = row
    return indexed


def enrich_day_payload(payload: Any, live_by_id: dict[str, dict[str, Any]]) -> Any:
    """Copy a dashboard payload, attaching the live snapshot to each row."""
    if not isinstance(payload, dict) or not isinstance(payload.get("rows"), list):
        return payload
    rows: list[Any] = []
    for row in payload["rows"]:
        if not isinstance(row, dict):
            rows.append(row)
            continue
        fixture_id = row.get("fixture_id", row.get("id"))
        snapshot = live_by_id.get(str(fixture_id)) if fixture_id is not None else None
        rows.append(attach_live_row(row, snapshot))
    return {**payload, "rows": rows}


def map_event(raw: dict[str, Any]) -> Event:
    event_id = str(_dig(raw, "fixture_id", "id", "event_id", "match_id") or "")
    participants = _participants(raw)
    home_name = next((p.name for p in participants if p.role == "home"), None)
    away_name = next((p.name for p in participants if p.role == "away"), None)
    name = str(_dig(raw, "name", "match_name", "title") or "")
    if not name and home_name and away_name:
        name = f"{home_name} vs {away_name}"

    competition = None
    league = _dig(raw, "competition", "league")
    if isinstance(league, dict):
        competition = map_competition(league)
    elif isinstance(league, (str, int)):
        competition = Competition(
            id=str(league),
            name=str(
                _dig(raw, "league_name", "competition_name")
                or soccer_league_name(league)
                # The engine sometimes sends the league NAME in the id field.
                or (league if isinstance(league, str) and real_league_name(league) else None)
                or f"League {league}"
            ),
        )
    elif _dig(raw, "league_name"):
        competition = Competition(
            id=str(_dig(raw, "league_id") or "") or None,
            name=str(_dig(raw, "league_name")),
        )

    score_obj = None
    score_raw = _dig(raw, "score", "ft_score", "result")
    if isinstance(score_raw, dict):
        home_s = _dig(score_raw, "home", "home_goals", "goals_home")
        away_s = _dig(score_raw, "away", "away_goals", "goals_away")
        try:
            home_n = int(home_s) if home_s is not None else None
            away_n = int(away_s) if away_s is not None else None
        except (TypeError, ValueError):
            home_n, away_n = None, None
        display = None
        if home_n is not None and away_n is not None:
            display = f"{home_n}-{away_n}"
        if home_n is not None or away_n is not None or display:
            score_obj = EventScore(home=home_n, away=away_n, display=display)
    elif isinstance(score_raw, str) and score_raw.strip() and score_raw.strip() != "-":
        score_obj = EventScore(display=score_raw.strip())

    totals = _dig(raw, "actual_totals", "totals", "stats")
    actual_totals = totals if isinstance(totals, dict) else None

    start = _parse_dt(_dig(raw, "datetime", "start_time", "kickoff", "date", "start"))
    calendar_date = None
    raw_date = _dig(raw, "date")
    if isinstance(raw_date, str) and len(raw_date) >= 10:
        calendar_date = raw_date[:10]
    elif start is not None:
        calendar_date = start.date().isoformat()

    live_hint = raw.get("_live")
    live_state: LiveState | None = None
    status = str(_dig(raw, "status", "phase", "state") or "") or None
    if isinstance(live_hint, dict):
        minute = _as_int(live_hint.get("minute"))
        detail = live_hint.get("status_detail")
        detail_text = str(detail).strip() if detail else None
        live_state = LiveState(
            is_live=True,
            minute=minute if minute is not None and minute > 0 else None,
            status_detail=detail_text or None,
        )
        status = "live"

    return Event(
        id=event_id or name or "unknown",
        name=name or "Unknown match",
        competition=competition,
        start_time=start,
        calendar_date=calendar_date,
        participants=participants,
        status=status,
        score=score_obj,
        live=live_state,
        actual_totals=actual_totals,
        unavailable_markets=tx.unavailable_markets(
            raw.get("markets_unavailable"),
            raw.get("markets_missing_reasons"),
        ),
    )


def _selection_for_market(
    market: str,
    prediction_code: Any,
    event: Event,
    market_payload: dict[str, Any],
) -> Selection:
    home = next((p.name for p in event.participants if p.role == "home"), "Home")
    away = next((p.name for p in event.participants if p.role == "away"), "Away")

    if market == "h2h":
        fallback = (str(prediction_code), str(prediction_code))
        key, default_label = H2H_LABELS.get(prediction_code, fallback)
        label = {"home": home, "away": away, "draw": "Pareggio"}.get(key, default_label)
        return Selection(id=key, name=label)

    if market.startswith("under_over_"):
        line = market.replace("under_over_", "").replace("_", ".")
        if prediction_code in (1, "1", True, "over"):
            return Selection(id="over", name=f"Over {line}")
        return Selection(id="under", name=f"Under {line}")

    if market == "goal_no_goal":
        if prediction_code in (1, "1", True, "goal", "yes"):
            return Selection(id="goal", name="Goal")
        return Selection(id="no_goal", name="No Goal")

    if market.startswith("cards_line_"):
        signal = market_payload.get("line_market_signal")
        if isinstance(signal, dict) and signal.get("direction"):
            # The direction is fixed per line (cards: always "under"); only an
            # active signal is a pick. Signal off = the engine picks nothing here.
            if signal.get("signal") is not True:
                return Selection(id=NO_PICK_ID, name=NO_PICK_NAME)
            direction = str(signal["direction"]).lower()
            line = market.replace("cards_line_", "").replace("_", ".")
            return Selection(id=direction, name=f"{direction.title()} {line}")
        if prediction_code in (1, "1"):
            return Selection(id="over", name="Over")
        return Selection(id="under", name="Under")

    if market.startswith("corners_line_"):
        # Corner (modello corners_dist_v1): nessun segnale di scommessa, si evidenzia il lato piu' probabile.
        line = market.replace("corners_line_", "").replace("_", ".")
        p_over = _clamp_confidence(market_payload.get("probability"))
        over = p_over >= 0.5 if p_over is not None else prediction_code in (1, "1", True, "over")
        return Selection(id="over", name=f"Over {line}") if over else Selection(id="under", name=f"Under {line}")

    if market == "dc":
        if prediction_code in _BINARY_CLASS_ZERO:
            # Class 0 of the binary 1X model: the away win.
            return Selection(id="away", name="2")
        mapping = {1: "1X", 2: "12", "1": "1X", "2": "12"}
        label = mapping.get(prediction_code, str(prediction_code))
        # Keep id aligned with the human label so settlement stays stable.
        return Selection(id=label, name=label)

    return Selection(id=str(prediction_code), name=str(prediction_code))


def _line_from_market(market: str, prefix: str) -> float | None:
    try:
        return float(market.removeprefix(prefix).replace("_", "."))
    except ValueError:
        return None


def _settle_soccer_market(market: str, selection: Selection, event: Event) -> bool | None:
    """Settle from FT score / totals. Prefer this over upstream `correct` flags."""
    score = event.score
    totals = event.actual_totals or {}
    sel = (selection.id or "").lower()
    name = (selection.name or "").strip().upper()

    if market == "h2h":
        if score is None or score.home is None or score.away is None:
            return None
        h, a = int(score.home), int(score.away)
        if sel == "home":
            return h > a
        if sel == "away":
            return a > h
        if sel == "not_home":
            return a >= h
        if sel in {"draw", "x"} or name in {"DRAW", "PAREGGIO", "X"}:
            return h == a
        return None

    if market == "dc":
        if score is None or score.home is None or score.away is None:
            return None
        h, a = int(score.home), int(score.away)
        if sel == "away":
            return a > h
        label = name or sel.upper()
        if label == "1X":
            return h >= a
        if label == "X2":
            return a >= h
        if label == "12":
            return h != a
        return None

    if market.startswith("under_over_"):
        if score is None or score.home is None or score.away is None:
            return None
        line = _line_from_market(market, "under_over_")
        if line is None:
            return None
        goals = int(score.home) + int(score.away)
        if sel == "over" or name.startswith("OVER"):
            return goals > line
        if sel == "under" or name.startswith("UNDER"):
            return goals < line
        return None

    if market == "goal_no_goal":
        if score is None or score.home is None or score.away is None:
            return None
        both = int(score.home) > 0 and int(score.away) > 0
        if sel == "goal":
            return both
        if sel in {"no_goal", "nogoal"}:
            return not both
        return None

    if market.startswith("corners_line_"):
        corners = totals.get("corners")
        line = _line_from_market(market, "corners_line_")
        if corners is None or line is None:
            return None
        try:
            corners_n = float(corners)
        except (TypeError, ValueError):
            return None
        if sel == "over" or name.startswith("OVER"):
            return corners_n > line
        if sel == "under" or name.startswith("UNDER"):
            return corners_n < line
        return None

    if market.startswith("cards_line_"):
        cards = totals.get("cards")
        if cards is None:
            return None
        line = _line_from_market(market, "cards_line_")
        if line is None:
            return None
        try:
            cards_n = float(cards)
        except (TypeError, ValueError):
            return None
        if sel == "over" or name.startswith("OVER"):
            return cards_n > line
        if sel == "under" or name.startswith("UNDER"):
            return cards_n < line
        return None

    return None


def _line_side(selection: Selection) -> str | None:
    sel = (selection.id or "").strip().lower()
    name = (selection.name or "").strip().lower()
    if sel == "over" or name.startswith("over"):
        return "over"
    if sel == "under" or name.startswith("under"):
        return "under"
    return None


def _running_line_total(market: str, event: Event) -> tuple[float, float] | None:
    """(total so far, line) for a totals market. None when the total is unknown."""
    if market.startswith("under_over_"):
        score = event.score
        if score is None or score.home is None or score.away is None:
            return None
        line = _line_from_market(market, "under_over_")
        if line is None:
            return None
        return float(int(score.home) + int(score.away)), line
    totals = event.actual_totals or {}
    if market.startswith("cards_line_"):
        raw_total, prefix = totals.get("cards"), "cards_line_"
    elif market.startswith("corners_line_"):
        raw_total, prefix = totals.get("corners"), "corners_line_"
    else:
        return None
    line = _line_from_market(market, prefix)
    if line is None or raw_total is None:
        return None
    try:
        return float(raw_total), line
    except (TypeError, ValueError):
        return None


def _live_line_locked(market: str, selection: Selection, event: Event) -> bool | None:
    """Color only what can no longer change.

    An Over is already won once the total is past the line. An Under is already
    lost at the same moment. Until then the market stays open.
    """
    side = _line_side(selection)
    running = _running_line_total(market, event)
    if side is None or running is None:
        return None
    total, line = running
    if total > line:
        return side == "over"
    return None


def _is_binary_soccer_market(market: str) -> bool:
    return (
        market.startswith("under_over_")
        or market.startswith("cards_line_")
        or market.startswith("corners_line_")
        or market == "goal_no_goal"
    )


def _confidence_for_selection(market: str, market_payload: dict[str, Any]) -> float | None:
    """Map upstream probability to P(selected outcome).

    For binary soccer markets, `probability` is P(class 1) (over / goal), not
    always P(chosen side). When prediction is class 0 (under / no_goal), use 1-p.
    The engine's `h2h` / `dc` models are binary too: class 0 (X2 / 2) is 1-p.
    Any other h2h / dc code (3-way picks) already carries its own probability.
    """
    p = _clamp_confidence(_dig(market_payload, "probability", "confidence", "p_model"))
    if p is None:
        return None
    if market in {"h2h", "dc"}:
        if market_payload.get("prediction") in _BINARY_CLASS_ZERO:
            return max(0.0, min(1.0, 1.0 - p))
        return p
    if not _is_binary_soccer_market(market):
        return p
    if market.startswith("corners_line_"):
        return max(p, 1.0 - p)  # la scelta e' sempre il lato piu' probabile (`_selection_for_market`)

    code = market_payload.get("prediction")
    # Class 1 → show p; class 0 → show 1-p (docs: predicted_probability).
    if code in (1, "1", True, "over", "goal", "yes"):
        return p
    if code in (0, "0", False, "under", "no_goal", "nogoal", "no"):
        return max(0.0, min(1.0, 1.0 - p))
    return p


def _class1_probability(market_payload: dict[str, Any]) -> float | None:
    """Raw P(class 1) for binary markets (over / goal)."""
    return _clamp_confidence(
        _dig(
            market_payload,
            "class_1_probability",
            "probability",
            "confidence",
            "p_model",
        )
    )


def _parse_1x2_probabilities(
    payload: dict[str, Any] | None,
) -> dict[str, float] | None:
    """Parse match-detail `predictions['1x2'].probabilities` → home/draw/away."""
    if not isinstance(payload, dict):
        return None
    raw = payload.get("probabilities")
    if not isinstance(raw, dict):
        return None
    mapped: dict[str, float] = {}
    for key, value in raw.items():
        k = str(key).strip().lower()
        p = _clamp_confidence(value)
        if p is None:
            continue
        if k in {"home", "1", "h"}:
            mapped["home"] = p
        elif k in {"draw", "x", "d", "pareggio"}:
            mapped["draw"] = p
        elif k in {"away", "2", "a"}:
            mapped["away"] = p
    if {"home", "draw", "away"} <= mapped.keys():
        return mapped
    return None


def _binary_side_probabilities(
    market: str,
    market_payload: dict[str, Any],
    selection: Selection,
) -> list[Probability]:
    """Emit both sides for OU / cards / GNG using P(class 1)."""
    p1 = _class1_probability(market_payload)
    if p1 is None:
        conf = _confidence_for_selection(market, market_payload)
        if conf is None:
            return []
        return [Probability(key=selection.id or "sel", label=selection.name, value=conf)]

    p0 = max(0.0, min(1.0, 1.0 - p1))
    if market.startswith(("under_over_", "cards_line_", "corners_line_")):
        prefix = next(p for p in ("under_over_", "cards_line_", "corners_line_") if market.startswith(p))
        line = market.removeprefix(prefix).replace("_", ".")
        over_label = f"Over {line}"
        under_label = f"Under {line}"
        return [
            Probability(key="over", label=over_label, value=p1),
            Probability(key="under", label=under_label, value=p0),
        ]
    if market == "goal_no_goal":
        return [
            Probability(key="goal", label="Goal", value=p1),
            Probability(key="no_goal", label="No Goal", value=p0),
        ]
    return []


def _h2h_probabilities_from_1x2(
    three_way: dict[str, float],
    event: Event,
) -> list[Probability]:
    home = next((p.name for p in event.participants if p.role == "home"), "Home")
    away = next((p.name for p in event.participants if p.role == "away"), "Away")
    return [
        Probability(key="home", label=home, value=three_way["home"]),
        Probability(key="draw", label="Pareggio", value=three_way["draw"]),
        Probability(key="away", label=away, value=three_way["away"]),
    ]


def _three_way_value(selection_id: str | None, three_way: dict[str, float]) -> float | None:
    """P(selection) from a home/draw/away board, for h2h and dc selections."""
    parts = {
        "home": ("home",),
        "draw": ("draw",),
        "away": ("away",),
        "not_home": ("draw", "away"),
        "1x": ("home", "draw"),
        "x2": ("draw", "away"),
        "12": ("home", "away"),
    }.get((selection_id or "").lower())
    if parts is None:
        return None
    return max(0.0, min(1.0, sum(three_way[key] for key in parts)))


def _dc_probabilities_from_1x2(three_way: dict[str, float]) -> list[Probability]:
    return [
        Probability(
            key="1X",
            label="1X",
            value=max(0.0, min(1.0, three_way["home"] + three_way["draw"])),
        ),
        Probability(
            key="X2",
            label="X2",
            value=max(0.0, min(1.0, three_way["draw"] + three_way["away"])),
        ),
        Probability(
            key="12",
            label="12",
            value=max(0.0, min(1.0, three_way["home"] + three_way["away"])),
        ),
    ]


def _pricing_from_card(card: dict[str, Any] | None) -> PricingInfo | None:
    if not isinstance(card, dict):
        return None

    def _num(key: str) -> float | None:
        try:
            val = card.get(key)
            if val is None:
                return None
            return float(val)
        except (TypeError, ValueError):
            return None

    pricing = PricingInfo(
        odds_decimal=_num("odd") if card.get("odd") is not None else _num("market_odd"),
        expected_value=_num("ev"),
        probability_edge=_num("prob_edge")
        if card.get("prob_edge") is not None
        else _num("edge"),
        fair_odds=_num("fair_odd")
        if card.get("fair_odd") is not None
        else _num("market_fair_odd"),
        bookmakers_count=int(card["bookmakers_count"])
        if isinstance(card.get("bookmakers_count"), (int, float))
        else None,
    )
    if (
        pricing.odds_decimal is None
        and pricing.expected_value is None
        and pricing.probability_edge is None
        and pricing.fair_odds is None
    ):
        return None
    return pricing


def _decision_from_card(card: dict[str, Any] | None) -> DecisionInfo | None:
    if not isinstance(card, dict):
        return None
    code = card.get("value_label") or card.get("decision")
    reason = card.get("value_reason")
    policy = card.get("policy_version")
    if code is None and reason is None:
        return None
    return DecisionInfo(
        code=str(code) if code is not None else None,
        reason=str(reason) if reason is not None else None,
        policy_version=str(policy) if policy is not None else None,
        low_reliability=True if card.get("low_reliability") is True else None,
    )


# Detail envelopes (`/dashboard/match/{id}`, `/oracle-detail`) leave the row's own
# `decision_cards` empty and send the cards one level up. Those cards are kept
# aside under this key and used only when the row has no cards of its own.
DETAIL_CARDS_KEY = "_detail_decision_cards"

# Markets whose decision can also come from another card market (same outcomes).
_CARD_MARKETS: dict[str, tuple[str, ...]] = {"h2h": ("h2h", "1x2")}
_THREE_WAY_OUTCOMES = {"home": {"home"}, "draw": {"draw"}, "away": {"away"}, "nothome": {"nothome", "noncasa"}}
_DC_OUTCOMES = {"1x": {"homedraw"}, "x2": {"drawaway"}, "12": {"homeaway"}, "away": {"away"}}
_LINE_PREFIXES = ("under_over_", "cards_line_", "corners_line_")


def _norm_text(value: Any) -> str:
    """Same normalization the engine uses to compare markets/outcomes."""
    return re.sub(r"[^a-z0-9]+", "", str(value or "").lower())


def _card_list(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [card for card in value if isinstance(card, dict)]


def _row_cards(row: dict[str, Any]) -> list[dict[str, Any]]:
    """The row's decision cards plus `best_decision` when it is not among them."""
    cards = _card_list(row.get("decision_cards"))
    best = row.get("best_decision")
    if isinstance(best, dict) and best.get("market") and not any(card == best for card in cards):
        cards.append(best)
    return cards


def _engine_outcome_keys(market: str, selection: Selection) -> set[str] | None:
    """Normalized engine outcome names (`card.outcome`) for the BFF selection.

    `None` for a market whose outcome names are not known here; an empty set
    for a known market whose selection has no engine outcome.
    """
    sel = _norm_text(selection.id)
    if market in {"h2h", "1x2"}:
        return set(_THREE_WAY_OUTCOMES.get(sel, ()))
    if market == "dc":
        return set(_DC_OUTCOMES.get(sel, ()))
    if market == "goal_no_goal":
        if sel in {"goal", "yes", "1"}:
            return {"yes", "goal"}
        if sel in {"nogoal", "no", "0"}:
            return {"no", "nogoal"}
        return set()
    for prefix in _LINE_PREFIXES:
        if market.startswith(prefix):
            line = _norm_text(market.removeprefix(prefix))
            # Older engine builds name the line card by the class code (1 = over).
            if sel in {"over", "1"}:
                return {f"over{line}", "1"}
            if sel in {"under", "0"}:
                return {f"under{line}", "0"}
            return set()
    return None


def _preferred_card(candidates: list[dict[str, Any]], run_id: Any) -> dict[str, Any]:
    """Official card first (the engine puts it in place of the model card), then
    the card of the same model run, then the market's best, then engine order."""
    official = next((card for card in candidates if card.get("is_official") is True), None)
    if official is not None:
        return official
    if run_id:
        same_run = next((card for card in candidates if card.get("run_id") == run_id), None)
        if same_run is not None:
            return same_run
    best = next((card for card in candidates if card.get("is_market_best") is True), None)
    return best if best is not None else candidates[0]


def _card_for_selection(
    cards: list[dict[str, Any]],
    market: str,
    market_payload: dict[str, Any],
    event: Event,
) -> dict[str, Any] | None:
    """The card for this market and for the outcome the BFF shows.

    One engine market can hold cards on several outcomes (3-way `1x2`/`dc`
    cards, an official card captured on another side). No card for the shown
    outcome means no decision: a card on another outcome is never borrowed.
    Only for a market whose outcome names are unknown the market's own card
    is used, as before.
    """
    selection = _selection_for_market(market, market_payload.get("prediction"), event, market_payload)
    wanted = _engine_outcome_keys(market, selection)
    run_id = market_payload.get("run_id")
    for card_market in _CARD_MARKETS.get(market, (market,)):
        market_key = _norm_text(card_market)
        same_market = [card for card in cards if _norm_text(card.get("market")) == market_key]
        if wanted is None:
            candidates = same_market
        else:
            candidates = [
                card
                for card in same_market
                if _norm_text(card.get("outcome") or card.get("pick")) in wanted
            ]
        if candidates:
            return _preferred_card(candidates, run_id)
    return None


def _event_in_play(event: Event) -> bool:
    if event.live is not None and event.live.is_live:
        return True
    return (event.status or "").strip().lower() == "live"


def _resolve_correct(
    market: str,
    selection: Selection,
    event: Event,
    market_payload: dict[str, Any],
) -> bool | None:
    # While the match is on, 1X2 and the lines still in range stay open.
    # An Over already past its line, or an Under already busted, is final.
    if _event_in_play(event):
        return _live_line_locked(market, selection, event)
    settled = _settle_soccer_market(market, selection, event)
    if settled is not None:
        return settled
    correct_raw = market_payload.get("correct")
    if correct_raw is True:
        return True
    if correct_raw is False:
        return False
    return None


ANOMALY_FEATURES_DEFAULTED = "features_defaulted"


def _features_defaulted(market_payload: dict[str, Any]) -> dict[str, Any]:
    """`features_defaulted` / `features_defaulted_count` as the engine sends them."""
    names = market_payload.get("features_defaulted")
    names = [str(n) for n in names if n] if isinstance(names, list) else []
    count = market_payload.get("features_defaulted_count")
    if isinstance(count, bool) or not isinstance(count, int):
        count = len(names)
    if count <= 0:
        return {}
    return {"features_defaulted_count": count, "features_defaulted": names}


def map_market_prediction(
    market: str,
    market_payload: dict[str, Any],
    event: Event,
    *,
    three_way: dict[str, float] | None = None,
    decision_card: dict[str, Any] | None = None,
    live_updated_at: datetime | None = None,
) -> UnifiedPrediction:
    selection = _selection_for_market(
        market,
        market_payload.get("prediction"),
        event,
        market_payload,
    )

    probabilities: list[Probability] = []
    confidence: float | None

    if market in {"h2h", "dc"} and three_way is not None:
        probabilities = (
            _h2h_probabilities_from_1x2(three_way, event)
            if market == "h2h"
            else _dc_probabilities_from_1x2(three_way)
        )
        # Recommended pick stays the legacy prediction; its probability comes
        # from the board, also for the binary picks X2 (h2h) and 2 (dc).
        confidence = _three_way_value(selection.id, three_way)
        if confidence is None:
            confidence = _confidence_for_selection(market, market_payload)
    elif _is_binary_soccer_market(market):
        probabilities = _binary_side_probabilities(market, market_payload, selection)
        matched = next((p for p in probabilities if p.key == (selection.id or "")), None)
        confidence = (
            matched.value
            if matched
            else _confidence_for_selection(market, market_payload)
        )
    else:
        confidence = _confidence_for_selection(market, market_payload)
        if confidence is not None:
            probabilities = [
                Probability(
                    key=selection.id or "sel",
                    label=selection.name,
                    value=confidence,
                )
            ]

    # When we already have a full outcome board (1x2 / both binary sides), keep
    # those probabilities intact. Decision-card p only fills confidence if the
    # board did not yield a value for the recommended pick.
    if confidence is None and isinstance(decision_card, dict):
        confidence = _clamp_confidence(
            _dig(decision_card, "predicted_probability", "p_model")
        )

    no_pick = selection.id == NO_PICK_ID
    if no_pick:
        confidence = None
    correct = None if no_pick else _resolve_correct(market, selection, event, market_payload)
    # PLAY / BORDERLINE / NO BET always come from the engine's decision card.
    decision = _decision_from_card(decision_card)

    model_name = tx.clean_text(
        _dig(decision_card or {}, "model_name") or market_payload.get("model_name")
    )
    run_id = tx.clean_text(
        _dig(decision_card or {}, "run_id") or market_payload.get("run_id")
    )
    generated_at = tx.parse_timestamp(
        market_payload.get("computed_at")
        or _dig(decision_card or {}, "computed_at", "captured_at")
    )
    limited_reason = None
    quality_payload = market_payload.get("data_quality")
    if not isinstance(quality_payload, dict) and isinstance(decision_card, dict):
        quality_payload = decision_card.get("data_quality")
    data_quality = quality_payload if isinstance(quality_payload, dict) else None
    if isinstance(data_quality, dict) and data_quality.get("xg_available") is False:
        limited_reason = "xg_unavailable"
    # Features the model expects and the engine filled with 0.0 for this market
    # (sent only for predictions computed in that request, not for stored snapshots).
    defaulted = _features_defaulted(market_payload)
    if defaulted:
        data_quality = {**(data_quality or {}), **defaulted}

    anomalies = tx.merge_anomalies(
        tx.probability_anomalies(
            market_payload.get("probability")
            or _dig(decision_card or {}, "predicted_probability", "p_model"),
            confidence,
        ),
        tx.engine_warnings(market_payload.get("warnings"), (decision_card or {}).get("warnings")),
        [ANOMALY_FEATURES_DEFAULTED] if defaulted else [],
    )

    return UnifiedPrediction(
        id=f"soccer_{event.id}_{market}",
        sport=SPORT,
        event=event,
        prediction=PredictionValue(type=market, selection=selection, confidence=confidence),
        probabilities=probabilities,
        provider=ProviderMetadata(name=PROVIDER, version=run_id),
        oracle_score=None,
        generated_at=generated_at,
        correct=correct,
        pricing=_pricing_from_card(decision_card),
        decision=decision,
        model=tx.model_info(model_name, run_id),
        availability=tx.availability(confidence, limited_reason=limited_reason),
        data_freshness=tx.data_freshness(predicted_at=generated_at, live_updated_at=live_updated_at),
        provenance=tx.provenance(
            PROVIDER,
            source="soccer-oracle/dashboard",
            data_quality=data_quality,
            decision_source="provider" if decision else None,
            decision_basis=tx.DECISION_BASIS_PROVIDER if decision else None,
        ),
        anomalies=anomalies,
        raw=market_payload,
    )


def _with_envelope_extras(
    merged: dict[str, Any], raw: dict[str, Any], envelope_cards: Any
) -> dict[str, Any]:
    """Envelope cards when the row has none; live snapshot attached to the envelope."""
    if not _card_list(merged.get("decision_cards")) and not isinstance(merged.get("best_decision"), dict):
        cards = _card_list(envelope_cards)
        if cards:
            merged[DETAIL_CARDS_KEY] = cards
    if not merged.get("predictions") and isinstance(raw.get("predictions"), dict) and raw["predictions"]:
        merged["predictions"] = raw["predictions"]
    if isinstance(raw.get("_live"), dict):
        # `enrich_day_payload` ran on the envelope: its live score/totals are the fresh ones.
        merged["_live"] = raw["_live"]
        for key in ("score", "actual_totals"):
            if key in raw:
                merged[key] = raw[key]
    return merged


def _normalize_match_row(raw: dict[str, Any]) -> dict[str, Any]:
    """Flatten dashboard match / oracle-detail envelopes into a day-row shape.

    - `/oracle-detail`: `{fixture_id, overview: {fixture: row}, probabilities: [card], ...}`;
    - `/dashboard/match/{id}`: `{fixture: row, decision_cards: [card], predictions, ...}`;
    - a flat row (day feed, older detail payloads) passes through unchanged.
    """
    overview = raw.get("overview")
    if isinstance(overview, dict) and "fixture" in overview:
        fixture = overview.get("fixture")
        if not isinstance(fixture, dict):
            # Engine warning `fixture_not_found`: nothing to map.
            return {"fixture_id": raw["fixture_id"]} if raw.get("fixture_id") is not None else {}
        merged = {**fixture}
        if merged.get("fixture_id") is None and raw.get("fixture_id") is not None:
            merged["fixture_id"] = raw["fixture_id"]
        return _with_envelope_extras(merged, raw, raw.get("probabilities"))
    if "fixture_id" in raw or "home" in raw:
        return raw
    fixture = raw.get("fixture")
    if isinstance(fixture, dict):
        merged = {**fixture}
        for key in (
            "predictions",
            "decision_cards",
            "best_decision",
            "actual_totals",
            "score",
            "status",
            "phase",
        ):
            if key in raw and key not in merged:
                merged[key] = raw[key]
        return _with_envelope_extras(merged, raw, raw.get("decision_cards"))
    return raw


def normalize_match_detail(payload: Any) -> Any:
    """A match-detail envelope as a flat day row (flat rows pass through).

    Normalizing before `enrich_day_payload` lets the live snapshot attach to the
    row itself, with the row's own status, as for the day feed.
    """
    return _normalize_match_row(payload) if isinstance(payload, dict) else payload


# Mercati del dettaglio partita che non passano dal modello binario "legacy": ognuno ha la sua
# lavagna di probabilita' e viene mappato da `map_new_markets`.
BOARD_MARKETS = frozenset({"risultato_esatto", "multigol"})

# Dalla stessa matrice dei gol del motore (`goal_matrix_markets`): ogni chiave del motore -> etichetta.
# `{home}` / `{away}` diventano i nomi delle squadre.
GOAL_MATRIX_BOARDS: dict[str, tuple[tuple[str, str], ...]] = {
    "handicap_home_1": (
        ("HOME_2PLUS", "{home} vince con 2+ gol di scarto"),
        ("HOME_1", "{home} vince con 1 gol di scarto"),
        ("NOT_HOME", "Pareggio o vince {away}"),
    ),
    "handicap_away_1": (
        ("AWAY_2PLUS", "{away} vince con 2+ gol di scarto"),
        ("AWAY_1", "{away} vince con 1 gol di scarto"),
        ("NOT_AWAY", "Pareggio o vince {home}"),
    ),
    "combo_1x2_ou_2_5": tuple(
        (f"{res}_{side}", f"{res} + {side.title()} 2,5") for res in ("1", "X", "2") for side in ("OVER", "UNDER")
    ),
    "combo_gg_ou_2_5": tuple(
        (f"{gg}_{side}", f"{label} + {side.title()} 2,5")
        for gg, label in (("GOAL", "Goal"), ("NOGOAL", "No Goal"))
        for side in ("OVER", "UNDER")
    ),
}
_TEAM_GOALS_MARKET = re.compile(r"^team_goals_(home|away)_(\d)_5$")
# Dalla matrice dei corner del motore (`corners_dist_v1`): corner per squadra e handicap corner (casa - trasf.).
_TEAM_CORNERS_MARKET = re.compile(r"^corners_team_(home|away)_(\d{1,2})_5$")
_CORNER_HANDICAP_MARKET = re.compile(r"^corners_handicap_home_([mp])(\d{1,2})_5$")


def is_board_market(market: str) -> bool:
    """Mercati del dettaglio con una lavagna propria, mappati da `map_new_markets` (non dal modello binario)."""
    return (
        market in BOARD_MARKETS
        or market in GOAL_MATRIX_BOARDS
        or bool(_TEAM_GOALS_MARKET.match(market))
        or bool(_TEAM_CORNERS_MARKET.match(market))
        or bool(_CORNER_HANDICAP_MARKET.match(market))
    )


def _corner_handicap(market: str) -> float | None:
    """Handicap della casa: `m2_5` -> -2,5, `p0_5` -> +0,5."""
    m = _CORNER_HANDICAP_MARKET.match(market)
    if not m:
        return None
    value = int(m.group(2)) + 0.5
    return -value if m.group(1) == "m" else value


def _signed_line(value: float) -> str:
    return f"{'+' if value > 0 else '-'}{abs(value):.1f}".replace(".", ",")


def _goal_matrix_rows(market: str, payload: dict[str, Any], home: str, away: str) -> list[tuple[str, str, float]]:
    """(chiave, etichetta, probabilita') di un mercato della matrice dei gol; vuoto se manca un'uscita."""
    raw = payload.get("probabilities")
    if not isinstance(raw, dict):
        return []
    team = _TEAM_GOALS_MARKET.match(market) or _TEAM_CORNERS_MARKET.match(market)
    handicap = _corner_handicap(market)
    if team:
        line = f"{team.group(2)},5"
        spec: tuple[tuple[str, str], ...] = (("OVER", f"Over {line}"), ("UNDER", f"Under {line}"))
    elif handicap is not None:
        spec = (("HOME", f"{{home}} {_signed_line(handicap)}"), ("AWAY", f"{{away}} {_signed_line(-handicap)}"))
    else:
        spec = GOAL_MATRIX_BOARDS.get(market, ())
    rows = []
    for key, label in spec:
        p = _clamp_confidence(raw.get(key))
        if p is None:
            return []
        rows.append((key.lower(), label.format(home=home, away=away), p))
    return rows


def _settle_goal_matrix(market: str, key: str, home: int, away: int) -> bool | None:
    team = _TEAM_GOALS_MARKET.match(market)
    if team:
        goals = home if team.group(1) == "home" else away
        over = goals > int(team.group(2))
        return over if key == "over" else not over if key == "under" else None
    diff, over = home - away, home + away >= 3
    if market in ("handicap_home_1", "handicap_away_1"):
        margin = diff if market == "handicap_home_1" else -diff
        return {"home_2plus": margin >= 2, "away_2plus": margin >= 2, "home_1": margin == 1,
                "away_1": margin == 1, "not_home": margin <= 0, "not_away": margin <= 0}.get(key)
    if market in ("combo_1x2_ou_2_5", "combo_gg_ou_2_5"):
        first, _, side = key.rpartition("_")
        if side not in ("over", "under"):
            return None
        part = {"1": diff > 0, "x": diff == 0, "2": diff < 0,
                "goal": home >= 1 and away >= 1, "nogoal": home == 0 or away == 0}.get(first)
        return None if part is None else part and (over if side == "over" else not over)
    return None

_EXACT_SCORE_KEY = re.compile(r"^(\d{1,2})-(\d{1,2})$")
_OTHER_SCORE_KEY = "ALTRO"
_DNB_LABELS = {"dnb_home": "DNB casa", "dnb_away": "DNB trasferta"}


def _dnb_probabilities(
    payload: dict[str, Any] | None, three_way: dict[str, float]
) -> dict[str, float] | None:
    """P(DNB casa), P(DNB trasferta): da `derived` se valido, altrimenti da 1x2 (P1/(P1+P2))."""
    derived = payload.get("derived") if isinstance(payload, dict) else None
    if isinstance(derived, dict):
        home = _clamp_confidence(derived.get("dnb_home"))
        away = _clamp_confidence(derived.get("dnb_away"))
        if home is not None and away is not None and 0.0 < home + away <= 1.0 + 1e-6:
            return {"dnb_home": home, "dnb_away": away}
    total = three_way["home"] + three_way["away"]
    if total <= 0:
        return None
    return {
        "dnb_home": three_way["home"] / total,
        "dnb_away": three_way["away"] / total,
    }


def _multigol_range(key: str) -> tuple[int, int] | None:
    match = re.match(r"^(\d{1,2})-(\d{1,2})$", key.strip())
    if not match:
        return None
    low, high = int(match.group(1)), int(match.group(2))
    return (low, high) if low <= high else None


def _finished_score(event: Event) -> tuple[int, int] | None:
    """Final score, only once the match is over (never while it is on)."""
    if _event_in_play(event):
        return None
    score = event.score
    if score is None or score.home is None or score.away is None:
        return None
    return int(score.home), int(score.away)


def _board_probabilities(
    market: str, payload: dict[str, Any]
) -> list[tuple[str, str, float]]:
    """(chiave, etichetta, probabilita') delle uscite valide di risultato esatto / multigol."""
    raw = payload.get("probabilities")
    if not isinstance(raw, dict):
        return []
    rows: list[tuple[str, str, float]] = []
    for key, value in raw.items():
        k = str(key).strip()
        if k.upper() == _OTHER_SCORE_KEY:
            k = _OTHER_SCORE_KEY
        p = _clamp_confidence(value)
        if p is None:
            continue
        if market == "risultato_esatto":
            if k == _OTHER_SCORE_KEY:
                rows.append((k, "Altro risultato", p))
            elif _EXACT_SCORE_KEY.match(k):
                rows.append((k, k, p))
        elif market == "multigol" and _multigol_range(k) is not None:
            rows.append((k, f"Multigol {k}", p))
    if market == "multigol":
        rows.sort(key=lambda r: _multigol_range(r[0]) or (99, 99))
    else:
        rows.sort(key=lambda r: (r[0] == _OTHER_SCORE_KEY, -r[2]))
    return rows


def _board_pick(
    market: str, rows: list[tuple[str, str, float]], payload: dict[str, Any]
) -> tuple[str, str, float]:
    if market == "risultato_esatto":
        wanted = str(payload.get("most_likely") or "").strip()
        for row in rows:
            if row[0] == wanted:
                return row
        scores = [r for r in rows if r[0] != _OTHER_SCORE_KEY]
        return max(scores or rows, key=lambda r: r[2])
    return max(rows, key=lambda r: r[2])


def _settle_board_market(
    market: str, key: str, event: Event, listed_scores: set[str]
) -> bool | None:
    final = _finished_score(event)
    if final is None:
        return None
    home, away = final
    if market == "dnb":
        if home == away:
            return None  # rimborso: ne' vinta ne' persa
        return home > away if key == "dnb_home" else away > home
    if market == "risultato_esatto":
        if key == _OTHER_SCORE_KEY:
            return f"{home}-{away}" not in listed_scores
        return key == f"{home}-{away}"
    if market == "multigol":
        bounds = _multigol_range(key)
        return None if bounds is None else bounds[0] <= home + away <= bounds[1]
    if _TEAM_CORNERS_MARKET.match(market) or _CORNER_HANDICAP_MARKET.match(market):
        return _settle_corner_matrix(market, key, event)
    return _settle_goal_matrix(market, key, home, away)


def settle_board_market(market: str, key: str, event: Event) -> bool | None:
    """Esito di una scelta di un mercato ricavato a partita finita (None = non regolabile o rimborso)."""
    return _settle_board_market(market, key, event, set())


def _settle_corner_matrix(market: str, key: str, event: Event) -> bool | None:
    """Corner finali per squadra (`actual_totals.corners_home/away`); None se il dato manca."""
    totals = event.actual_totals or {}
    home, away = _as_int(totals.get("corners_home")), _as_int(totals.get("corners_away"))
    if home is None or away is None:
        return None
    team = _TEAM_CORNERS_MARKET.match(market)
    if team:
        corners = home if team.group(1) == "home" else away
        over = corners > int(team.group(2))
        return over if key == "over" else not over if key == "under" else None
    handicap = _corner_handicap(market)
    if handicap is None:
        return None
    home_wins = home + handicap > away
    return home_wins if key == "home" else not home_wins if key == "away" else None


def _board_prediction(
    market: str,
    event: Event,
    selection: Selection,
    probabilities: list[Probability],
    payload: dict[str, Any] | None,
    correct: bool | None,
    live_updated_at: datetime | None,
) -> UnifiedPrediction:
    payload = payload or {}
    confidence = next(
        (p.value for p in probabilities if p.key == (selection.id or "")), None
    )
    model_name = tx.clean_text(payload.get("model_name"))
    run_id = tx.clean_text(payload.get("run_id"))
    generated_at = tx.parse_timestamp(payload.get("computed_at"))
    return UnifiedPrediction(
        id=f"soccer_{event.id}_{market}",
        sport=SPORT,
        event=event,
        prediction=PredictionValue(type=market, selection=selection, confidence=confidence),
        probabilities=probabilities,
        provider=ProviderMetadata(name=PROVIDER, version=run_id),
        oracle_score=None,
        generated_at=generated_at,
        correct=correct,
        model=tx.model_info(model_name, run_id),
        availability=tx.availability(confidence),
        data_freshness=tx.data_freshness(predicted_at=generated_at, live_updated_at=live_updated_at),
        provenance=tx.provenance(PROVIDER, source="soccer-oracle/dashboard"),
        anomalies=tx.merge_anomalies(
            tx.probability_anomalies(confidence, confidence),
            tx.engine_warnings(payload.get("warnings")),
        ),
        raw=payload,
    )


def map_new_markets(
    nested: dict[str, Any],
    three_way: dict[str, float] | None,
    event: Event,
    live_updated_at: datetime | None = None,
) -> list[UnifiedPrediction]:
    """Draw No Bet (da 1x2), risultato esatto, multigol e i mercati della matrice dei gol (gol per squadra,
    handicap -1, combo). Una chiave mancante o malformata = niente mercato."""
    out: list[UnifiedPrediction] = []
    home = next((p.name for p in event.participants if p.role == "home"), "Home")
    away = next((p.name for p in event.participants if p.role == "away"), "Away")

    if three_way is not None:
        one_x_two = nested.get("1x2") if isinstance(nested.get("1x2"), dict) else nested.get("match_result")
        dnb = _dnb_probabilities(one_x_two if isinstance(one_x_two, dict) else None, three_way)
        if dnb is not None:
            names = {"dnb_home": home, "dnb_away": away}
            probabilities = [
                Probability(key=key, label=names[key], value=dnb[key])
                for key in ("dnb_home", "dnb_away")
            ]
            best = max(probabilities, key=lambda p: p.value)
            out.append(
                _board_prediction(
                    "dnb",
                    event,
                    Selection(id=best.key, name=best.label),
                    probabilities,
                    one_x_two if isinstance(one_x_two, dict) else None,
                    _settle_board_market("dnb", best.key, event, set()),
                    live_updated_at,
                )
            )

    for market in ("risultato_esatto", "multigol"):
        payload = nested.get(market)
        if not isinstance(payload, dict):
            continue
        rows = _board_probabilities(market, payload)
        if not rows:
            continue
        key, label, _ = _board_pick(market, rows, payload)
        listed = {r[0] for r in rows}
        out.append(
            _board_prediction(
                market,
                event,
                Selection(id=key, name=label),
                [Probability(key=k, label=lbl, value=v) for k, lbl, v in rows],
                payload,
                _settle_board_market(market, key, event, listed),
                live_updated_at,
            )
        )

    for market, payload in nested.items():
        mkey = str(market)
        if mkey in BOARD_MARKETS or not is_board_market(mkey) or not isinstance(payload, dict):
            continue
        rows = _goal_matrix_rows(mkey, payload, home, away)
        if not rows:
            continue
        key, label, _ = max(rows, key=lambda r: r[2])
        out.append(
            _board_prediction(
                mkey,
                event,
                Selection(id=key, name=label),
                [Probability(key=k, label=lbl, value=v) for k, lbl, v in rows],
                payload,
                _settle_board_market(mkey, key, event, set()),
                live_updated_at,
            )
        )
    return out


def map_row_predictions(raw: dict[str, Any]) -> list[UnifiedPrediction]:
    row = _normalize_match_row(raw)
    event = map_event(row)
    nested = row.get("predictions")
    # Row cards (day feed, flat detail rows), else the envelope cards of a detail:
    # both matched by market and by the outcome shown.
    cards = _row_cards(row) or _card_list(row.get(DETAIL_CARDS_KEY))
    row_quality = row.get("data_quality") if isinstance(row.get("data_quality"), dict) else None
    live_hint = row.get("_live")
    live_updated_at = (
        tx.parse_timestamp(live_hint.get("captured_at")) if isinstance(live_hint, dict) else None
    )

    def card_for(market: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        return _card_for_selection(cards, market, payload, event) if market and cards else None

    if isinstance(nested, dict):
        three_way = _parse_1x2_probabilities(
            nested.get("1x2") if isinstance(nested.get("1x2"), dict) else None
        )
        # Also accept probabilities nested directly under a match_result alias.
        if three_way is None and isinstance(nested.get("match_result"), dict):
            three_way = _parse_1x2_probabilities(nested.get("match_result"))

        out: list[UnifiedPrediction] = []
        for market, market_payload in nested.items():
            mkey = str(market)
            # Fold 1x2 board into h2h/dc — do not emit a separate market row.
            if mkey in {"1x2", "match_result"} or is_board_market(mkey):
                continue
            if not isinstance(market_payload, dict):
                continue
            payload = dict(market_payload)
            if row_quality is not None and "data_quality" not in payload:
                payload["data_quality"] = row_quality
            out.append(
                map_market_prediction(
                    mkey,
                    payload,
                    event,
                    three_way=three_way if mkey in {"h2h", "dc"} else None,
                    decision_card=card_for(mkey, payload),
                    live_updated_at=live_updated_at,
                )
            )

        # Detail payload with 1x2 but missing legacy h2h: synthesize recommended from argmax.
        if three_way is not None and not any(p.prediction.type == "h2h" for p in out):
            argmax = max(three_way.items(), key=lambda kv: kv[1])[0]
            # String code: 0 would read as the binary model's "Not Home".
            h2h_payload = {"prediction": argmax, "probability": three_way[argmax]}
            out.insert(
                0,
                map_market_prediction(
                    "h2h",
                    h2h_payload,
                    event,
                    three_way=three_way,
                    decision_card=card_for("h2h", h2h_payload),
                    live_updated_at=live_updated_at,
                ),
            )
        if three_way is not None and not any(p.prediction.type == "dc" for p in out):
            dc_board = {
                "1X": three_way["home"] + three_way["draw"],
                "X2": three_way["draw"] + three_way["away"],
                "12": three_way["home"] + three_way["away"],
            }
            best_dc = max(dc_board.items(), key=lambda kv: kv[1])[0]
            # String code: 0 would read as the binary model's "Away".
            dc_payload = {"prediction": best_dc, "probability": dc_board[best_dc]}
            out.append(
                map_market_prediction(
                    "dc",
                    dc_payload,
                    event,
                    three_way=three_way,
                    decision_card=card_for("dc", dc_payload),
                    live_updated_at=live_updated_at,
                )
            )
        out.extend(map_new_markets(nested, three_way, event, live_updated_at))
        return out

    if isinstance(nested, list):
        return [
            map_market_prediction(
                str(item.get("market") or item.get("type") or "unknown"),
                item,
                event,
                decision_card=card_for(str(item.get("market") or ""), item),
                live_updated_at=live_updated_at,
            )
            for item in nested
            if isinstance(item, dict)
        ]

    if "market" in row or "probability" in row:
        market = str(row.get("market") or "match_winner")
        return [
            map_market_prediction(
                market,
                row,
                event,
                decision_card=card_for(market, row),
                live_updated_at=live_updated_at,
            )
        ]
    return []


# Raw multi-class models of the engine ("cards"/"corners": a bucket number, not a line). They have no
# readable label and, when the engine lists them, usually no promoted model: the app shows the explicit
# line markets (cards_line_X, ...) instead, so these are dropped here for every route that maps predictions.
HIDDEN_MARKETS = frozenset({"cards", "corners"})


def is_displayable(prediction: UnifiedPrediction) -> bool:
    return prediction.prediction.type not in HIDDEN_MARKETS


def map_day_payload(payload: Any) -> list[UnifiedPrediction]:
    predictions: list[UnifiedPrediction] = []
    for raw in _as_list(payload):
        if not isinstance(raw, dict):
            continue
        predictions.extend(p for p in map_row_predictions(raw) if is_displayable(p))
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


def parse_prediction_id(prediction_id: str) -> tuple[str, str] | None:
    if not prediction_id.startswith("soccer_"):
        return None
    rest = prediction_id[len("soccer_") :]
    parts = rest.split("_")
    if len(parts) < 2:
        return None
    if parts[0].isdigit():
        return parts[0], "_".join(parts[1:])
    return parts[0], "_".join(parts[1:])
