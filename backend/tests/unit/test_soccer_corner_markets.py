"""Corner dal modello a distribuzione del motore (corners_dist_v1): lato piu' probabile, per squadra, handicap."""

import pytest

from app.providers.soccer import mapper
from tests.unit.test_soccer_new_markets import _row

LINES = {
    "corners_line_9_5": {"prediction": 1, "probability": 0.42, "model_name": "corner_model",
                         "line_market_signal": {"signal": True, "direction": "over"}},
    "corners_line_8_5": {"prediction": 1, "probability": 0.61, "model_name": "corner_model"},
}
MATRIX = {
    "corners_team_home_4_5": {"probabilities": {"OVER": 0.58, "UNDER": 0.42}, "model_name": "corner_matrix"},
    "corners_team_away_3_5": {"probabilities": {"OVER": 0.47, "UNDER": 0.53}, "model_name": "corner_matrix"},
    "corners_handicap_home_m2_5": {"probabilities": {"HOME": 0.36, "AWAY": 0.64}, "model_name": "corner_matrix"},
    "corners_handicap_home_p0_5": {"probabilities": {"HOME": 0.63, "AWAY": 0.37}, "model_name": "corner_matrix"},
}


def _map(predictions, *, corners=None, **kwargs):
    row = _row(predictions, **kwargs)
    if corners is not None:
        row["actual_totals"] = {"corners": corners[0] + corners[1],
                                "corners_home": corners[0], "corners_away": corners[1]}
    return {p.prediction.type: p for p in mapper.map_row_predictions(row)}


def test_total_lines_pick_the_most_likely_side_ignoring_the_signal():
    preds = _map(LINES)
    line = preds["corners_line_9_5"]
    assert line.prediction.selection.id == "under"  # P(over) 0,42: piu' probabile l'Under, segnale ignorato
    assert line.prediction.selection.name == "Under 9.5"
    assert line.prediction.confidence == pytest.approx(0.58)
    assert [(p.key, p.label) for p in line.probabilities] == [("over", "Over 9.5"), ("under", "Under 9.5")]
    assert preds["corners_line_8_5"].prediction.selection.id == "over"
    assert preds["corners_line_8_5"].prediction.confidence == pytest.approx(0.61)


def test_total_lines_settled_from_the_corner_total():
    preds = _map(LINES, score=(1, 0), status="FT", corners=(5, 3))
    assert preds["corners_line_9_5"].correct is True  # Under 9,5 con 8 corner
    assert preds["corners_line_8_5"].correct is False  # Over 8,5 con 8 corner


def test_matrix_boards_with_labels_and_most_likely_pick():
    preds = _map(MATRIX)
    team = preds["corners_team_home_4_5"]
    assert [(p.key, p.label) for p in team.probabilities] == [("over", "Over 4,5"), ("under", "Under 4,5")]
    assert team.prediction.selection.id == "over"
    hc = preds["corners_handicap_home_m2_5"]
    assert [p.label for p in hc.probabilities] == ["Inter -2,5", "Milan +2,5"]
    assert hc.prediction.selection.id == "away"
    assert [p.label for p in preds["corners_handicap_home_p0_5"].probabilities] == ["Inter +0,5", "Milan -0,5"]
    assert all(p.correct is None for p in preds.values())


def test_no_duplicate_rows_from_the_binary_mapper():
    preds = mapper.map_row_predictions({"fixture_id": 1, "home": {"name": "A"}, "away": {"name": "B"},
                                        "predictions": MATRIX})
    types = [p.prediction.type for p in preds]
    assert len(types) == len(set(types)) == len(MATRIX)


def test_matrix_boards_settled_from_team_corners():
    preds = _map(MATRIX, score=(2, 1), status="FT", corners=(6, 4))
    assert preds["corners_team_home_4_5"].correct is True  # Over 4,5 con 6
    assert preds["corners_team_away_3_5"].correct is False  # Under 3,5 con 4
    assert preds["corners_handicap_home_m2_5"].correct is True  # 6 - 2,5 < 4: vince Milan +2,5
    assert preds["corners_handicap_home_p0_5"].correct is True  # 6 + 0,5 > 4


def test_unsettled_without_team_corners():
    preds = _map(MATRIX, score=(2, 1), status="FT")
    assert all(p.correct is None for p in preds.values())
