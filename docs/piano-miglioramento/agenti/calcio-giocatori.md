# Calcio-giocatori: marcatori e cartellini giocatori

**Stato (2026-12-07):** commit `1542189` su `worktree-agent-a168f5a4325cb2e4d` (repo ia_predict_soccer), non pushato. Feature v3 scritte e validate, **spente** (`PLAYER_FEATURE_SET=v3` per accenderle). Dettagli: `docs/player_features_v3.md` nel repo.

## Baseline onesta
Walk-forward su copia DB (316.072 righe, 4 fold espansivi per data, primo 40% solo training, stessi fold per attuale e candidata). Famiglia di confronto: voting logreg+HGB (la foresta è troppo lenta per confronti ripetuti): i delta valgono, i valori assoluti non coincidono col job.
La precisione sui primi N per partita non è una metrica del prodotto (si mostrano probabilità per giocatore): riportata solo come controllo (top 3: marcatori 0,269 -> 0,272; cartellini 0,210 -> 0,214).

## Numeri prima / dopo (regola: log loss e Brier giù, ECE non su)
| Mercato | Impostazione | Log loss | Brier | ECE | AUC |
|---|---|---|---|---|---|
| Marcatori | attuale | 0,26261 | 0,07300 | 0,00453 | 0,7446 |
| Marcatori | v3 | 0,26157 | 0,07276 | 0,00323 | 0,7479 |
| Cartellini (titolari) | attuale | 0,42690 | 0,13009 | 0,00157 | 0,5877 |
| Cartellini (titolari) | v3 (forma) | 0,42647 | 0,12998 | 0,00128 | 0,5905 |

## Cosa è passato
- **Marcatori**: tutti e tre i gruppi da soli (minuti/titolarità, forma, avversario) e insieme; ogni fold migliora, IC95% del delta log loss [-0,0012; -0,0009]. Guadagno reale ma piccolo (0,4%). Migliora anche sui soli titolari (0,2991 -> 0,2978).
- **Cartellini**: solo la forma (falli e gialli pesati sulle ultime partite), guadagno ~0,1%.

## Cosa no, e perché
- Cartellini, minuti attesi: nel rumore (IC include 0, un fold peggiora).
- Cartellini, avversario/arbitro: passa da solo, ma unito alla forma l'ECE sale di 0,00004 (regola violata): non adottato.
- Nessuna xG individuale a DB: la forma usa tiri e tiri in porta (solo dove ci sono statistiche: top5 e coppe).

## Avvertenze
- Misurato senza foresta: prima di promuovere, riaddestrare con la famiglia completa e controllare top5/coppe/altri (`auto_promote` lo fa già).
- Corretto prima del commit un look-ahead: la media generale dei falli dell'arbitro usava anche il futuro per la prima partita del dataset (ora costante 24).
- Compute oltre il budget (circa 55 minuti di orologio con CPU contesa).

## Prossimo passo
Allenare v3 con la famiglia completa su una macchina libera, confrontare con la production sugli stessi fold e promuovere solo i marcatori. Poi formazioni SportAPI7 come feature (assenze, titolarità prevista) e, per i cartellini, ritestare avversario/arbitro con più dati.

## Esiti: riaddestramento con la famiglia completa (2026-12-07, agente giocatori-v3)
Commit `a081574` su `worktree-agent-a4d5af527d65cc85e` (non pushato). Walk-forward v1 contro v3, stessi fold, voting di produzione con foresta (nessun campionamento, 316.072 righe, n_jobs=2). Dettagli in `docs/player_features_v3.md`.

| Mercato | Set | Log loss | Brier | ECE | AUC |
|---|---|---|---|---|---|
| Marcatori | v1 | 0,26256 | 0,07300 | 0,00424 | 0,7448 |
| Marcatori | v3 | 0,26151 | 0,07275 | 0,00367 | 0,7483 |
| Cartellini (titolari) | v1 | 0,42686 | 0,13008 | 0,00090 | 0,5880 |
| Cartellini | v3 | 0,42646 | 0,12998 | 0,00298 | 0,5908 |

- **Marcatori: SI all'accensione.** Delta log loss -0,00106 (IC95% [-0,00119; -0,00090]), 4 fold su 4 migliorano, ECE giu' in ogni fold, top5/coppe/altri tutti meglio.
- **Cartellini: la regola passa (ECE +0,0021, tolleranza 0,01) ma e' marginale** (0,1%, 2 fold su 4 con IC che include 0, ECE su in 3 fold, gruppo "altri" leggermente peggio): consiglio NO. Per accendere solo i marcatori: `PLAYER_FEATURE_SET=v3` e `PLAYER_CARDS_FEATURE_SET=v1` (variabile nuova).
- Promozione: automatica (`auto_promote`, mai force). Marcatori v3 promosso dal job. Cartellini: bloccata dal controllo "gruppo coppe" (vale anche per v1): di fatto manuale.
- Training v3 marcatori: job 823 s, picco 1,5 GB (v1 ~2x piu' veloce); cartellini 288 s, 1,2 GB. Rischio Railway: 04:30 e 04:45 possono sovrapporsi; le predizioni ogni 10 min costano ~+28 s/+18 s a giro. Il testo del job dice "2-3 minuti": non vale piu'.
- Difetto corretto: le formazioni probabili SportAPI7 (`predicted_lineups/predict.py`) non costruivano le colonne extra: con bundle v3 errore silenzioso. Test in `tests/service/player_v3_serving_test.py`.
