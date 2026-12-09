# Valutatore (calcio): gate di promozione temporale

**Stato (2026-12-07):** commit `93a7c7d` su `claude/wonderful-noether-slhg74` (repo ia_predict_soccer), non pushato. Test nuovi: 23/23. Nessun training reale eseguito (niente DB).

## Cosa risulta dal codice
- `ml_training` -> `run_manual_retrain` -> `train_all_markets` -> `train_market`: **ricerca e punteggio del champion erano già walk-forward** (`_build_temporal_cv`, fold espansivi su `prediction_at`). Il `StratifiedKFold(shuffle=True)` di `fit_utility.py` / `fit_search_best_model.py` sta nelle pipeline legacy under/over, non nel job giornaliero.
- Il vero punto debole del gate era il confronto: `promotion_policy.compare_candidate_to_production` metteva a confronto due `selection_score` salvati da run diversi (dati e fold diversi), senza mercato. La promozione resta manuale (`promote_with_policy`); il job registra solo candidati.
- La data c'è: `prediction_at = date_match`, usata per ordinare.

## Regole del banco di prova
1. Righe ordinate per data partita; fold espansivi; nessun training con data >= al test (partite alla stessa data/ora mai divise).
2. Candidato e modello in uso **riaddestrati** sullo stesso training di ogni fold e valutati sullo stesso test (non l'artefatto già addestrato su tutta la storia).
3. Metriche: log loss, Brier, ECE. Passa se log loss e Brier non peggiorano e ECE non peggiora oltre 0,01 (salvo log loss migliorato di almeno 0,01).
4. Dove le quote ci sono (h2h, goal_no_goal, under/over): confronto anche con la probabilità del mercato senza margine (`prob_norm_*`), sulle stesse righe. **Non confrontabili:** dc (1X è uno di tre esiti sovrapposti), corner e cartellini (soglia fissa, non una linea quotata). Il motivo è scritto nel risultato.
5. Il confronto col mercato è riportato ma **non blocca** (`require_beat_market=False`): oggi nessun modello batte il mercato su 1X2 e bloccherebbe ogni promozione. Decisione da prendere.

## Cosa ho cambiato
- `promotion_cv` (env `PROMOTION_CV`, `AppConfig.promotion_cv`): default `temporal`; `stratified_shuffle` solo per confronto.
- Nuovi `src/ml/validation/promotion_cv.py` e `src/ml/evaluation/same_fold_gate.py`.
- `train_multi_market`: stessi fold (ora senza ambiguità sulle date uguali), confronto con la production PRIMA di salvare, risultato in `metrics.same_fold_gate` e `details`.
- `promotion_policy`: se `same_fold_gate` c'è (e riguarda la production attuale) decide lui; altrimenti vecchio confronto, con `method` dichiarato. `require_same_fold_comparison` lo rende obbligatorio.
- `FitUtility` / `FitUtilitySearchBestModel`: CV di default temporale.

## Effetto atteso sul job giornaliero
Stessa ricerca e stesso champion. In più, per ogni mercato in produzione, 5 riaddestramenti del candidato (con calibratore) e 5 della production: tempo del job in crescita, stimato +20-40% (non misurato). I candidati arrivano nel registry con `same_fold_gate`; i fold possono variare di poco rispetto a ieri (confini spostati sulle date uguali), quindi i `selection_score` non sono confrontabili con quelli dei giorni scorsi.

## Come verificarlo su Railway
1. Log dello scheduler dopo `ml_training`: nessuna riga "Confronto sugli stessi fold non eseguito".
2. `GET /metrics/{market}`: `latest.metrics.same_fold_gate` con `cv: temporal`, `n_folds`, `delta_vs_production`, `passed`, `market`/`market_comparison_reason`.
3. `training_summary.json` nel bucket: `details.promotion_cv` e `cv_folds`.
4. `GET` della valutazione promozione (`evaluate_promotion`): `comparison.method == same_folds_temporal`.
5. Per il confronto col vecchio schema: `PROMOTION_CV=stratified_shuffle` su una run manuale.

## Rischi e segnalazioni (feature, non toccate)
- `train_market` salva in `best_models/<mercato>/<mercato>_champion.pkl` **senza data**: se la production punta a quella chiave, il job la sovrascrive in silenzio. Il confronto la legge prima di salvare, ma va verificato su Railway quali chiavi puntano le production.
- Quote storiche con orario di cattura ignoto: se sono quote di chiusura, in training portano informazione non disponibile prima della partita.
- Medie stagionali (`calculate_mean`): usano solo partite precedenti della stessa stagione, nessun futuro. Il primo match di stagione non ha medie.
- Iperparametri scelti e valutati sugli stessi fold: ottimismo di selezione, non look-ahead. Il primo 45% delle righe non è mai in test.
- Con `require_same_fold_comparison=False` i mercati che non passano da `train_market` (market_1x2, totals, btts, marcatori) restano sul vecchio confronto.

## Prossimo passo
Rapporto per mercato contro il mercato, con ROI e CLV sulle quote di chiusura (`oracle/backtest/clv.py`, `closing_odds_capture_service.py`, `passo6_soglie_e_roi.py`): poi decidere `require_beat_market` e la soglia per attivare `require_same_fold_comparison`.
