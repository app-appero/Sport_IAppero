"""Mercati nuovi di Tennis-Oracle (extra_v2): numero di set, handicap game, O/U game a piu' linee."""

from app.providers.tennis import mapper


def _raw(extra, *, played=True):
    raw = {
        "event_key": 900,
        "event_date": "2026-10-13",
        "event_first_player": "J. Sinner",
        "event_second_player": "C. Alcaraz",
        "tournament_name": "Test Open",
        "extra_markets": extra,
    }
    if played:
        raw["event_status"] = "Finished"
        raw["live_score"] = {
            "sets": [
                {"score_first": "6", "score_second": "3", "score_set": "1"},
                {"score_first": "4", "score_second": "6", "score_set": "2"},
                {"score_first": "6", "score_second": "4", "score_set": "3"},
            ],
            "final_result": "2 - 1",
        }
    return raw


def _extra(market, selection, probability, line):
    return {
        "market": market,
        "selection": selection,
        "probability": probability,
        "line": line,
        "model_version": "extra_v2",
        "model_name": "extra",
    }


def _by_id(preds):
    return {p.id: p for p in preds}


def test_number_of_sets_labels_both_sides_and_settles():
    preds = mapper.map_predictions_payload(
        [_raw([_extra("number_of_sets", "3 sets", 0.62, 2.5)])]
    )
    pred = next(p for p in preds if p.prediction.type == "number_of_sets")
    assert pred.id == "tennis_900_number_of_sets@2.5"
    assert pred.prediction.selection.id == "sets_3"
    assert pred.prediction.selection.name == "3 set"
    assert pred.prediction.line == 2.5
    assert [(x.key, x.label) for x in pred.probabilities] == [
        ("sets_2", "2 set"),
        ("sets_3", "3 set"),
    ]
    assert round(sum(x.value for x in pred.probabilities), 6) == 1.0
    assert pred.correct is True  # 2-1: tre set giocati

    two = mapper.map_predictions_payload([_raw([_extra("number_of_sets", "2 sets", 0.7, 2.5)])])
    assert next(p for p in two if p.prediction.type == "number_of_sets").correct is False


def test_handicap_uses_real_player_names_and_settles_on_games():
    # Game: Sinner 16, Alcaraz 13.
    extra = [
        _extra("handicap_games", "First Player -3.5", 0.40, -3.5),  # 16-3.5=12.5 > 13? no
        _extra("handicap_games", "Second Player +4.5", 0.60, -4.5),  # 13+4.5=17.5 > 16 si
        _extra("handicap_games", "First Player -2.5", 0.45, -2.5),  # 13.5 > 13 si
    ]
    preds = _by_id(mapper.map_predictions_payload([_raw(extra)]))
    first = preds["tennis_900_handicap_games@-3.5"]
    assert first.prediction.selection.name == "J. Sinner -3.5"
    assert [(x.label, x.value) for x in first.probabilities] == [
        ("J. Sinner -3.5", 0.40),
        ("C. Alcaraz +3.5", 0.6),
    ]
    assert first.correct is False
    assert preds["tennis_900_handicap_games@-2.5"].correct is True
    assert preds["tennis_900_handicap_games@-4.5"].correct is True


def test_second_player_handicap_side_is_settled_with_its_own_sign():
    # Stesso id per linea: tengo solo il lato "Second Player".
    pred = mapper.map_predictions_payload(
        [_raw([_extra("handicap_games", "Second Player +3.5", 0.6, -3.5)])]
    )[-1]
    assert pred.prediction.selection.id == "player_2"
    assert pred.prediction.selection.name == "C. Alcaraz +3.5"
    assert [x.label for x in pred.probabilities] == ["J. Sinner -3.5", "C. Alcaraz +3.5"]
    assert pred.correct is True


def test_over_under_games_has_three_lines_with_distinct_ids():
    extra = [
        _extra("over_under_games", "Over 20.5", 0.7, 20.5),
        _extra("over_under_games", "Under 21.5", 0.55, 21.5),
        _extra("over_under_games", "Over 22.5", 0.4, 22.5),
    ]
    preds = _by_id(mapper.map_predictions_payload([_raw(extra)]))
    assert set(preds) == {
        "tennis_900_over_under_games@20.5",
        "tennis_900_over_under_games@21.5",
        "tennis_900_over_under_games@22.5",
    }
    # 29 game totali
    assert preds["tennis_900_over_under_games@20.5"].correct is True
    assert preds["tennis_900_over_under_games@21.5"].correct is False
    assert preds["tennis_900_over_under_games@22.5"].correct is True
    mid = preds["tennis_900_over_under_games@21.5"]
    assert [x.label for x in mid.probabilities] == ["Over 21.5", "Under 21.5"]
    assert mid.probabilities[0].value == 0.45


def test_unplayed_match_leaves_new_markets_open():
    extra = [
        _extra("number_of_sets", "2 sets", 0.6, 2.5),
        _extra("handicap_games", "First Player -3.5", 0.4, -3.5),
        _extra("over_under_games", "Over 21.5", 0.5, 21.5),
    ]
    preds = mapper.map_predictions_payload([_raw(extra, played=False)])
    assert [p.correct for p in preds] == [None, None, None]


def test_unknown_selection_format_falls_back_to_plain_label():
    pred = mapper.map_predictions_payload(
        [_raw([_extra("handicap_games", "boh", 0.5, -3.5)], played=False)]
    )[-1]
    assert pred.prediction.selection.name == "boh"
    assert len(pred.probabilities) == 1


def _raw_with_sets(extra, sets, final_result):
    raw = _raw(extra)
    raw["live_score"] = {
        "sets": [
            {"score_first": a, "score_second": b, "score_set": str(i + 1)} for i, (a, b) in enumerate(sets)
        ],
        "final_result": final_result,
    }
    return raw


def test_tiebreak_in_match_labels_both_sides_and_settles():
    preds = mapper.map_predictions_payload([_raw([_extra("tiebreak_in_match", "Tie-break No", 0.71, None)])])
    pred = next(p for p in preds if p.prediction.type == "tiebreak_in_match")
    assert pred.prediction.selection.id == "tiebreak_no"
    assert [(x.key, x.label) for x in pred.probabilities] == [
        ("tiebreak_yes", "Tie-break Sì"),
        ("tiebreak_no", "Tie-break No"),
    ]
    assert pred.correct is True  # 6-3 4-6 6-4: nessun 7-6

    with_tb = _raw_with_sets(
        [_extra("tiebreak_in_match", "Tie-break Yes", 0.55, None)], [("7", "6"), ("6", "4")], "2 - 0"
    )
    assert next(p for p in mapper.map_predictions_payload([with_tb])).correct is True
    retired = _raw_with_sets(
        [_extra("tiebreak_in_match", "Tie-break No", 0.7, None)], [("6", "4"), ("2", "1")], "1 - 0"
    )
    assert next(p for p in mapper.map_predictions_payload([retired])).correct is None


def test_first_set_games_lines_settle_on_first_set_only():
    preds = _by_id(
        mapper.map_predictions_payload(
            [_raw([
                _extra("first_set_games", "Over 8.5", 0.68, 8.5),  # 6-3 = 9 game
                _extra("first_set_games", "Under 9.5", 0.55, 9.5),
                _extra("first_set_games", "Over 10.5", 0.30, 10.5),
            ])]
        )
    )
    assert preds["tennis_900_first_set_games@8.5"].correct is True
    assert preds["tennis_900_first_set_games@9.5"].correct is True
    assert preds["tennis_900_first_set_games@10.5"].correct is False
    assert preds["tennis_900_first_set_games@9.5"].prediction.selection.id == "under"


def test_unplayed_match_leaves_tiebreak_and_first_set_games_open():
    preds = mapper.map_predictions_payload(
        [_raw([
            _extra("tiebreak_in_match", "Tie-break No", 0.7, None),
            _extra("first_set_games", "Over 9.5", 0.5, 9.5),
        ], played=False)]
    )
    assert all(p.correct is None for p in preds if p.prediction.type in {"tiebreak_in_match", "first_set_games"})
