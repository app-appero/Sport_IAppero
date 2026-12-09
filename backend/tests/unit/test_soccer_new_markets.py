"""Mercati nuovi del dettaglio partita Soccer-Oracle: Draw No Bet, risultato esatto, multigol."""

import pytest

from app.providers.soccer import mapper


def _row(predictions, *, score=None, status="NS"):
    row = {
        "fixture_id": 555,
        "status": status,
        "home": {"name": "Inter"},
        "away": {"name": "Milan"},
        "league": "Serie A",
        "predictions": predictions,
    }
    if score is not None:
        row["score"] = {"home": score[0], "away": score[1]}
    return row


ONE_X_TWO = {
    "probabilities": {"HOME": 0.50, "DRAW": 0.30, "AWAY": 0.20},
    "model_name": "x",
    "run_id": "r1",
}
ESATTO = {
    "probabilities": {
        "1-0": 0.12, "1-1": 0.14, "2-1": 0.10, "0-1": 0.08, "2-0": 0.09, "0-0": 0.07,
        "0-2": 0.04, "1-2": 0.06, "2-2": 0.04, "3-0": 0.03, "ALTRO": 0.23,
    },
    "model_name": "risultato_esatto",
    "run_id": "r2",
    "most_likely": "1-1",
}
MULTIGOL = {
    "probabilities": {"3-5": 0.30, "1-2": 0.50, "1-3": 0.70},
    "model_name": "multigol",
    "run_id": "r3",
}


def _map(predictions, **kwargs):
    return {p.prediction.type: p for p in mapper.map_row_predictions(_row(predictions, **kwargs))}


def test_dnb_from_derived_when_present():
    derived = {"dc_1x": 0.8, "dnb_home": 0.7, "dnb_away": 0.3}
    by_type = _map({"1x2": {**ONE_X_TWO, "derived": derived}})
    dnb = by_type["dnb"]
    assert dnb.id == "soccer_555_dnb"
    assert [(p.key, p.label) for p in dnb.probabilities] == [
        ("dnb_home", "Inter"),
        ("dnb_away", "Milan"),
    ]
    assert dnb.probabilities[0].value == pytest.approx(0.7)
    assert dnb.prediction.selection.id == "dnb_home"


def test_dnb_computed_from_1x2_without_derived():
    dnb = _map({"1x2": ONE_X_TWO})["dnb"]
    assert dnb.probabilities[0].value == pytest.approx(0.5 / 0.7)
    assert dnb.probabilities[1].value == pytest.approx(0.2 / 0.7)
    assert dnb.prediction.confidence == pytest.approx(0.5 / 0.7)


def test_dnb_settlement_and_void_on_draw():
    assert _map({"1x2": ONE_X_TWO}, score=(2, 0), status="FT")["dnb"].correct is True
    assert _map({"1x2": ONE_X_TWO}, score=(0, 1), status="FT")["dnb"].correct is False
    assert _map({"1x2": ONE_X_TWO}, score=(1, 1), status="FT")["dnb"].correct is None
    assert _map({"1x2": ONE_X_TWO})["dnb"].correct is None


def test_no_new_market_without_the_key():
    by_type = _map({"1x2": ONE_X_TWO})
    assert "risultato_esatto" not in by_type and "multigol" not in by_type
    assert "dnb" not in _map({})


def test_risultato_esatto_board_and_pick():
    pred = _map({"1x2": ONE_X_TWO, "risultato_esatto": ESATTO})["risultato_esatto"]
    assert pred.prediction.selection.id == "1-1"
    assert pred.prediction.confidence == pytest.approx(0.14)
    values = [p.value for p in pred.probabilities]
    assert values[:-1] == sorted(values[:-1], reverse=True)
    assert pred.probabilities[-1].key == "ALTRO"
    assert pred.probabilities[-1].label == "Altro risultato"
    assert len(pred.probabilities) == 11


def test_risultato_esatto_settlement():
    hit = _map({"risultato_esatto": ESATTO}, score=(1, 1), status="FT")["risultato_esatto"]
    miss = _map({"risultato_esatto": ESATTO}, score=(2, 1), status="FT")["risultato_esatto"]
    assert hit.correct is True and miss.correct is False
    live = _map({"risultato_esatto": ESATTO}, score=(1, 1), status="live")["risultato_esatto"]
    assert live.correct is None
    # 4-0 non e' tra i punteggi elencati: la scelta ALTRO sarebbe vinta
    other = {**ESATTO, "most_likely": "ALTRO"}
    won = _map({"risultato_esatto": other}, score=(4, 0), status="FT")["risultato_esatto"]
    assert won.prediction.selection.id == "ALTRO" and won.correct is True


def test_multigol_keeps_the_three_ranges_in_order():
    pred = _map({"multigol": MULTIGOL})["multigol"]
    assert [p.key for p in pred.probabilities] == ["1-2", "1-3", "3-5"]
    assert [p.label for p in pred.probabilities] == ["Multigol 1-2", "Multigol 1-3", "Multigol 3-5"]
    # fasce sovrapposte: le probabilita' non sommano a 1 e non vengono normalizzate
    assert sum(p.value for p in pred.probabilities) == pytest.approx(1.5)
    assert pred.prediction.selection.id == "1-3"


def test_multigol_settlement_inclusive_bounds():
    pred = _map({"multigol": MULTIGOL}, score=(2, 1), status="FT")["multigol"]
    assert pred.correct is True  # 3 gol dentro 1-3 (estremo incluso)
    pred = _map({"multigol": MULTIGOL}, score=(0, 0), status="FT")["multigol"]
    assert pred.correct is False


def test_malformed_boards_are_skipped():
    by_type = _map({"risultato_esatto": {"probabilities": "boh"}, "multigol": {"probabilities": {"x": 0.5}}})
    assert "risultato_esatto" not in by_type and "multigol" not in by_type
