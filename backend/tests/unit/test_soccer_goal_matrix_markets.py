"""Gol per squadra, handicap -1 e combo dalla matrice dei gol del motore (dettaglio partita)."""

import pytest

from app.providers.soccer import mapper
from tests.unit.test_soccer_new_markets import _map

MATRIX = {
    "team_goals_home_1_5": {"probabilities": {"OVER": 0.45, "UNDER": 0.55}, "model_name": "goal_matrix"},
    "team_goals_away_0_5": {"probabilities": {"OVER": 0.70, "UNDER": 0.30}, "model_name": "goal_matrix"},
    "handicap_home_1": {"probabilities": {"HOME_2PLUS": 0.22, "HOME_1": 0.23, "NOT_HOME": 0.55}},
    "handicap_away_1": {"probabilities": {"AWAY_2PLUS": 0.14, "AWAY_1": 0.18, "NOT_AWAY": 0.68}},
    "combo_1x2_ou_2_5": {"probabilities": {"1_OVER": 0.28, "1_UNDER": 0.16, "X_OVER": 0.06,
                                           "X_UNDER": 0.19, "2_OVER": 0.19, "2_UNDER": 0.12}},
    "combo_gg_ou_2_5": {"probabilities": {"GOAL_OVER": 0.43, "GOAL_UNDER": 0.12,
                                          "NOGOAL_OVER": 0.11, "NOGOAL_UNDER": 0.34}},
}


def test_boards_map_with_team_names_and_most_likely_pick():
    preds = _map(MATRIX)
    assert set(MATRIX) <= set(preds)
    hc = preds["handicap_home_1"]
    assert [p.label for p in hc.probabilities] == [
        "Inter vince con 2+ gol di scarto", "Inter vince con 1 gol di scarto", "Pareggio o vince Milan"]
    assert hc.prediction.selection.id == "not_home"
    assert hc.prediction.confidence == pytest.approx(0.55)
    assert preds["combo_1x2_ou_2_5"].prediction.selection.name == "1 + Over 2,5"
    assert preds["combo_gg_ou_2_5"].prediction.selection.name == "Goal + Over 2,5"
    team = preds["team_goals_home_1_5"]
    assert [(p.key, p.label) for p in team.probabilities] == [("over", "Over 1,5"), ("under", "Under 1,5")]
    assert team.prediction.selection.id == "under"
    assert team.correct is None


def test_no_duplicate_rows_from_the_binary_mapper():
    preds = mapper.map_row_predictions({"fixture_id": 1, "home": {"name": "A"}, "away": {"name": "B"},
                                        "predictions": MATRIX})
    types = [p.prediction.type for p in preds]
    assert len(types) == len(set(types)) == len(MATRIX)


def test_settled_from_the_final_score():
    preds = _map(MATRIX, score=(3, 1), status="FT")
    assert preds["handicap_home_1"].correct is False  # scelta "pareggio o vince Milan", finisce 3-1
    assert preds["combo_1x2_ou_2_5"].correct is True  # 1 + Over 2,5
    assert preds["combo_gg_ou_2_5"].correct is True  # Goal + Over 2,5
    assert preds["team_goals_home_1_5"].correct is False  # Under 1,5 di Inter, che ne fa 3
    assert preds["team_goals_away_0_5"].correct is True  # Milan segna


@pytest.mark.parametrize(("market", "key", "score", "expected"), [
    ("handicap_away_1", "away_1", (1, 2), True),
    ("handicap_away_1", "not_away", (2, 2), True),
    ("handicap_home_1", "home_1", (2, 0), False),
    ("combo_1x2_ou_2_5", "x_under", (1, 1), True),
    ("combo_1x2_ou_2_5", "2_under", (0, 3), False),
    ("combo_gg_ou_2_5", "nogoal_over", (3, 0), True),
    ("team_goals_away_2_5", "over", (0, 3), True),
])
def test_settlement_rules(market, key, score, expected):
    assert mapper._settle_goal_matrix(market, key, *score) is expected


def test_missing_outcome_drops_the_market():
    broken = {"combo_gg_ou_2_5": {"probabilities": {"GOAL_OVER": 0.5, "GOAL_UNDER": 0.5}}}
    assert "combo_gg_ou_2_5" not in _map(broken)
