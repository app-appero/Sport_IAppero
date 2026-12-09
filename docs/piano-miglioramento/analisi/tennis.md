# Analisi tennis — tennis_oracle (main 5128df6, 2026-12-07)

Sola lettura.

## Dal 17/11
`value_decision` e `void_odds` pubblicati (c057984); cattura quote di chiusura e `GET /api/published-predictions/clv-summary` (docs/SCHEDULING.md:425-505). Ancora aperti: scostamento train/serve (`match_winner_missing_feature_policy` = "zero", `config.py:173`), calibratore non usato in inferenza, `prediction_data_quality_history_enabled` false (`config.py:181`).

## Mercati
- **Vincente (v4)**: voting LR+XGB+HGB, 38 feature (Elo, ranking, forma, H2H, fatica, superficie, ATP, 6 colonne quote). Holdout: log loss 0,5500 vs mercato 0,5525, AUC 0,789. Walk-forward: 0,5567 vs mercato 0,5591; **in serving oggi 0,5630** (ECE 0,037). Value bet soglia 3%: ROI −2,5% su 2.515. Registro champion `public_model_registry`.
- **Primo set (v2)**: walk-forward con quote 1° set: log loss 0,605 (RF), ROI −4,9%/−5,9% su 31 fold.
- **Over/Under game 20,5**: AUC 0,58, ROI −4,4%/−5,6%, 16.566 righe; solo una linea.
- Mercati extra in `EXTRA_MARKET_PREDICTORS` (`services/extra_market_predictions.py:58-61`) senza ciclo di promozione.
- Assenti: totale set, handicap, tie-break, risultato esatto.

## Dove si perde qualità
- 13 colonne ATP a 0 in serving: +0,0062 log loss, 8% di pronostici invertiti.
- Calibratori valutati ma non applicati.
- Backtest probabilmente su quote di chiusura; CLV su 9 tip su 92, ROI −19,9% (n=91).
- Nessuna feature sul servizio (`serve_stats_features.py` non promosso) pur avendo `statistics` e `scores` a DB (`entity/fixture.py:41-42`).
- Elo a K fisso, H2H come conteggi grezzi, ranking WTA assente (`ranking_history.py:22`), riaddestramento manuale.

## Top 5
1. Fine dello scostamento train/serve: riaddestrare senza colonne ATP o con imputazione (alto, S: `predictor.py:86-95`, `config.py:173`).
2. Calibratore in inferenza (medio, M: `predictor.py`, `services/calibration.py`).
3. CLV come criterio di promozione e di pubblicazione (medio, M: `published_clv_summary.py`, `public_model_registry.py`).
4. Feature servizio, Elo dinamico per superficie, fatica in minuti (medio, M).
5. Riaddestramento schedulato con promozione solo se batte il mercato su log loss e CLV (medio, L).

## Nuovi mercati (servono le quote del provider)
Totale set 2,5/3,5 e risultato esatto dal modello vincitore (S/M); O/U game più linee (S); handicap set/game (M); tie-break (M); live e secondo set (L, servono dati punto per punto).

## Provider, bot, frontend
Unico provider API-Tennis (chiave in query string; piano non nel repo). Bot Telegram: pronostici, risultati, abbonamenti (`/piano`, `/abbonati`), feedback, whitelist beta (`telegram/bot.py`). Frontend React 19 + Vite: solo pannello admin tabellare.
