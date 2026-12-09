# Calcio gol: Over/Under 1,5/2,5/3,5 e Goal/No Goal

**Stato (2026-12-07):** commit `5788357` sul branch `worktree-agent-aa46da47b703536c7` (repo ia_predict_soccer, partito da `93a7c7d`), non pushato. Nessun modello promosso, nessuna modifica al serving. Test nuovi 21/21.

## Come ho misurato
Copia locale del DB. Stessi fold temporali espansivi (`promotion_cv`, 5 fold, test = ultimo 55% delle righe), candidato e riferimento riaddestrati su ogni fold e valutati sulle stesse righe. Impostazione attuale = 33 feature (6 quote + 27 statistiche stagionali), ricerca di `train_multi_market` ridotta (random search a 4 combinazioni, foresta da 100 alberi, niente stacking/SMOTE, n_jobs=1) e calibrazione isotonica. Passa se log loss e Brier migliorano e l'ECE non peggiora; riporto anche fold vinti, intervallo bootstrap 95% del delta di log loss e confronto col mercato senza margine. Script: `backend/scripts/analysis/calcio_gol_esperimenti.py`; numeri completi in `docs/reports/calcio_gol_esperimenti/`.

## Prima e dopo (log loss / Brier / ECE)
| Mercato | Attuale | Miglior candidato | Mercato senza margine |
|---|---|---|---|
| U/O 2,5 (15.917 righe) | 0,6780 / 0,2392 / 0,0155 | forma+Poisson 0,6769 / 0,2388 / 0,0154 (non significativo) | 0,6692 / 0,2384 / 0,0115 |
| GG/NG (test 2.081 righe) | 0,6946 / 0,2490 / 0,0348 | dataset largo 0,6826 / 0,2448 / 0,0211 | 0,6828 / 0,2448 / 0,0180 |
| U/O 3,5 (9.416) | 0,6114 / 0,2107 / 0,0112 | xG vuoto 0,6063 / 0,2084 / 0,0097 | 0,6016 / 0,2064 / 0,0195 |
| U/O 1,5 (9.435) | 0,5223 / 0,1704 / 0,0096 | xG vuoto 0,5217 / 0,1703 / 0,0067 (non significativo) | 0,5180 / 0,1691 / 0,0201 |

## Cosa è passato
- **GG/NG su dataset largo (passa, significativo):** righe = partite con quote U/O 2,5 + statistiche (~16.000 invece di ~2.100; target dai gol veri, coincide al 100% con quello delle quote GG). Delta log loss −0,012 (IC95 −0,023/−0,002), Brier −0,0042, ECE −0,014, 4 fold su 5. Pareggia il mercato (−0,0002, IC include 0): oggi il modello a 6 quote lo perde di 0,012. Funziona anche dove mancano le quote GG. Con forma e Poisson in più nessun guadagno ulteriore sul log loss.
- **xG vuoto su U/O 3,5 (passa, significativo):** −0,0051 log loss, −0,0023 Brier, ECE −0,0015, 4 fold su 5. Aggiungere xG con lo 0 dà −0,0037 ma ECE +0,0016: il vuoto vale circa 0,0014 in più.
- **U/O 1,5:** xG vuoto passa sulla lettera ma il guadagno (−0,0006, 2 fold su 5) è rumore.

## Cosa non è passato
- **xG vuoto su U/O 2,5:** +0,0003 log loss. Il 41% delle righe ha xG 0 perché nel 2020-22 il provider non lo dava (99% di zeri), nel 2023+ solo il 10%.
- **Forma (gol fatti/subiti recenti):** 2,5 e 1,5 nessun guadagno; 3,5 −0,0055 ma ECE +0,0007, quindi non passa alla lettera.
- **Poisson/Dixon-Coles come feature:** 2,5 e 1,5 peggiora il Brier; 3,5 −0,0054 ma ECE +0,0019. Con forma+Poisson su 2,5 passa di misura (−0,0011, IC include 0): non vale il costo di portarlo in serving.
- Nessun candidato batte il mercato su U/O (perdono di 0,004-0,009).

## Scoperta fuori dai 3 miglioramenti
La calibrazione isotonica di U/O 2,5 produce probabilità esatte 0 o 1 (27 righe p=1,0 in test). Il log loss dopo la calibrazione è 0,6780 contro 0,6719 prima e 0,6718 limitando le probabilità a [0,02, 0,98]: −0,006, più di qualunque feature. Coerente con il report del 14/09 (log loss 0,6723 prima, 0,6828 dopo). Su 1,5, 3,5 e GG non succede.

## Prossimo passo
1. Valutatore: limitare l'output della calibrazione a [0,02, 0,98] (o sigmoide quando l'isotonica tocca 0/1) in `CalibrationService`, poi rimisurare U/O 2,5.
2. Portare in training e serving il GG/NG largo: `src/ml/markets/goal_no_goal_wide.py` costruisce le righe; serve il frame di previsione U/O 2,5 per GG (le colonne mancanti il serving le riempie con 0, attenzione). Poi il valutatore decide la promozione.
3. U/O 3,5: `mask_missing_xg` identico in training e serving, 4 colonne aggiunte alle 33.
4. Limiti: ricerca iperparametri ridotta, stesso ottimismo di selezione per tutte le varianti; il vantaggio di GG largo è misurato sul sottoinsieme con quote GG (2023-25 e da settembre 2026).
