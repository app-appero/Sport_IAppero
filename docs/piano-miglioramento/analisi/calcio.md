# Analisi calcio — ia_predict_soccer (main e2c4970, 2026-12-07)

Sola lettura. `best_models/` nel repo contiene solo `api_quota_state.json`: gli stati champion vengono dai report, non dai file dei modelli.

## Mercati
- **1X2**: walk-forward 20 fold (`backend/scripts/analysis/walk_forward_1x2_benchmark_result.json`): log loss mercato senza margine 0,974, rf_with_odds 0,979, Dixon-Coles 0,990. Nessun modello batte il mercato. h2h (voting, 60 feature, log loss 0,600, ECE 0,0096) e dc (RF, log loss 0,561) promossi il 15/09 con metriche CV di training, non contro il mercato.
- **Over/Under 1,5/2,5/3,5** (14/09, 33 feature, `docs/reports/report_promozioni_20260914.md`): 1,5 RF log loss 0,538 AUC 0,583; 2,5 logistica log loss 0,683 AUC 0,610 ECE 0,0217; 3,5 promosso forzando il gate (AUC 0,598); 4,5 ancora con 69 feature legacy.
- **Goal/No Goal**: voting su 6 feature di sole quote, 1.013 righe; nessuna differenza significativa dal mercato (n=746).
- **Corner**: ritirati il 21/09 (ROI −3%/−9%, AUC 0,51–0,54).
- **Cartellini squadra** 3,5–6,5: promossi, tre linee forzate, solo quote; ROI non documentato.
- **Marcatori** log loss 0,267 AUC 0,744; **cartellini giocatori** AUC 0,59 (`docs/player_features_v2.md`); feature v2 spente (guadagno nel rumore).
- Schedine `backend/src/oracle/betslip`; ledger e CLV `backend/src/oracle/ledger`, `backtest/clv.py`.
- Assenti: primo tempo (`score_ht` a DB), combo GG+Over, handicap, tiri, risultato esatto.

## Dove si perde qualità
- **Gate di promozione con CV mescolata** (StratifiedKFold shuffle=True: `fit_utility.py:105,313,376`, `fit_search_best_model.py:158`): metriche ottimistiche, leakage temporale probabile. Il walk-forward c'è solo negli script di benchmark.
- **Quasi solo quote in input**: un modello fatto di sole quote non può battere il mercato. Quote storiche con orario di cattura ignoto (`df_odds_service.py:67-91`).
- Dati: quote segnaposto nel training fino al 16/09; odds-api e sports-api senza partite in comune (U/O 2,5: 76% odds-api); xG mancante = 0 nel 45,5% delle righe.
- Tre promozioni forzate a mano; il gate su selection_score a volte contraddice log loss e Brier; `min_edge` 2% (`decision_policy.py:74`) non validato sul ROI.
- Elo e Dixon-Coles non sono nel serving; h2h, dc e 1X2 non riconciliati.
- `ml_training` riaddestra ogni giorno tutti i mercati (`job_settings.py:112`) senza walk-forward né controllo del drift.

## Top 5
1. Walk-forward come gate di promozione (alto, M: `fit_utility.py`, `fit_search_best_model.py`, `model_registry.py`).
2. ROI e CLV per mercato sulle quote di chiusura ora catturate (alto, S/M: `closing_odds_capture_service.py`, `clv.py`, `passo6_soglie_e_roi.py`).
3. xG mancante come NaN + `features_defaulted` (medio, M).
4. Dixon-Coles/Elo come esperti e coerenza tra 1X2, dc e U/O (medio, M: `src/ml/experts`, `h2h_dc_coherence.py`).
5. Soglie decisionali tarate sul ROI con intervalli bootstrap; riaddestramento settimanale o su evento (medio, S: `decision_policy.py`, `scheduler.py`).

## Nuovi mercati
- Doppia chance, Draw No Bet derivati da h2h (S).
- GG+Over, risultato e U/O primo tempo (M; servono `score_ht` e quote).
- Risultato esatto dalla matrice Poisson/Dixon-Coles (M; quote assenti a DB).
- Marcatore anytime/primo con formazioni SportAPI7 (M).
- Tiri di squadra (M/L; dati sì, quote no). Corner solo con quote di chiusura (L).

## Provider e rischi
API-Sports 7.500/giorno (`app_config.py:103,187`); The Odds API solo offline; SportAPI7 Pro ~1.000–1.300 chiamate/mese. Credenziali nella storia git (audit P0), dump nel repo 434 MB, picchi RAM api 4,35 GB.

## Frontend
React 18 + Vite, `App.jsx` 1.351 righe, navigazione `?page=`; pannello operativo con login (dashboard, matches, oracle, betslip, ml-lab, diagnostics, monitoring, data-quality, settings). Nessuna libreria di grafici. Non è un sito pubblico.

## Dal 17/11
CLV per decisione e mercato, job `closing_odds_capture`, pausa quota corretta, FantAppero dismesso, FotMob sostituito da SportAPI7.
