# Tennis vincente (v4): scostamento train/serve e calibrazione

Repo `tennis_oracle`, branch `claude/wonderful-noether-slhg74`, commit `b05aa1e` (non pushato).

## Stato
Il modello v4 (38 feature) e' addestrato con 13 colonne di anagrafica ATP (eta', altezza, mano, livello/round/best_of del torneo, flag match trovato; elenco in `ENRICHMENT_FEATURE_COLUMNS`, `train_baseline.py:260`). In training vengono dal join per nome con i file risultati ATP (`atp_singles_enrichment.py`), che esistono solo a partita finita. In serving non c'e' nulla da cui costruirle per una partita futura: `predictor.ATP_DEFAULTS` le scarta e `match_winner_missing_feature_policy="zero"` le riempie con 0. Le altre 25 feature (Elo, forma, H2H, ranking, quote) sono costruite dal serving con la stessa logica del training: un test lo verifica sulla stessa partita. Per questo non c'e' una "stessa funzione" da riusare per le 13: va tolta la dipendenza.

## Numeri (benchmark walk-forward 17/11, log loss, mercato 0,55906)
- Come serve oggi (zeri): 0,56300 (peggio del mercato, +0,0039)
- Colonne come mancanti (policy `impute`): 0,55666
- Addestrato senza le 13 colonne: 0,55669 (7/8 fold meglio del mercato)
- Con le colonne vere (irraggiungibili in serving): 0,55677
Le 13 colonne non aggiungono nulla: la strada piu' pulita e' toglierle.

## Cosa e' cambiato
- Training: `selected_feature_columns(..., exclude=)` e variabile `TENNIS_EXCLUDE_ENRICHMENT_FEATURES=1` (vale per search, voting, walk-forward, calibrazione); `publish_v4_model --exclude-enrichment`. Default invariato.
- Inferenza: flag `match_winner_apply_calibration` (default False), `match_winner_calibration_method` (platt), `match_winner_calibration_run_id` (None = ultimo). Il calibratore e' cercato in `reports/calibration/artifacts/calibration_run_<id>_<versione>_<modello>_<metodo>.pkl` per lo stesso modello; se manca resta la probabilita' grezza con warning `calibration_unavailable:...`. Il risultato espone `prob_player_1_win_raw`.
- Test: `backend/tests/test_serving_training_parity.py` (12 test).

## Verifica su Railway
1. Sul server, con il DB: `TENNIS_EXCLUDE_ENRICHMENT_FEATURES=1 python -m backend.src.app.ml.training.publish_v4_model --models-dir <dir temporanea> --exclude-enrichment`. Controllare nel report log loss holdout (atteso vicino a 0,555) e `feature_columns` del pkl: 25 colonne, nessuna delle 13.
2. Con la stessa variabile, rilanciare il job `run_calibration` per v4 includendo `voting_ensemble`: oggi gli artefatti salvati sono solo di `logistic_regression` e `random_forest`, nessuno per il modello in produzione.
3. Sostituire il pkl in produzione solo se log loss <= mercato. Poi confrontare le probabilita' pubblicate prima/dopo (`/api/next-fixtures/predictions`, warning `missing_feature_columns` deve sparire) e guardare `GET /api/published-predictions/clv-summary`.
4. Calibrazione: impostare `MATCH_WINNER_APPLY_CALIBRATION=true` (e, se serve, `MATCH_WINNER_CALIBRATION_METHOD`) solo dopo che il run di calibrazione del nuovo modello mostra log loss/ECE migliori su OOS. Nel run 21 la Platt migliora LR di 0,0027 di log loss; per il voting non c'e' ancora un dato.

## Prossimo passo
Eseguire 1-2 sul server e decidere la promozione. Dopo il riaddestramento `serving_unavailable_feature_columns` (lettura data_quality) segnala ancora le 13 colonne come lacuna sistemica: va letto dal pkl attivo (da fare).
