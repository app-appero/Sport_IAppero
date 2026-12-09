# Calcio esiti (1X2, doppia chance, Draw No Bet)

**Stato (2026-12-07):** lavoro nel worktree `worktree-agent-a7cfc602c9a1f7e1b` di ia_predict_soccer, non pushato (hash nel rapporto). Test nuovi 18/18. Calcolo: ~25 min, n_jobs=1, nessuna chiamata esterna.

## Metodo
DB locale (copia prod 7/12). Baseline = ricostruzione dell'impostazione attuale (i pkl non ci sono): h2h = voto logistica+RF, dc = RF, class_weight balanced, SelectKBest(20), calibrazione isotonica cv=3, iperparametri fissi. 5 fold temporali espansivi (`promotion_cv`), gate `same_fold_gate`, candidato e baseline riaddestrati sugli stessi fold. Regola: log loss e Brier migliorano, ECE non peggiora. Mercato = quote senza margine (dc e DNB derivati dalle quote 1X2). h2h = "vince la casa" (binario, come in produzione). Script: `backend/scripts/analysis/esiti_h2h_dc_dnb_benchmark.py` (risultati nel JSON accanto).

## Numeri (log loss / Brier / ECE)
| Mercato | Baseline | Mercato | Variante | Esito |
|---|---|---|---|---|
| h2h (8.393 righe test) | 0,6031 / 0,2070 / 0,0105 | 0,5986 / 0,2064 / 0,0243 | +Elo/DC 0,6007 / 0,2072 / 0,0157 | scartata: Brier ed ECE peggio |
| | | | calibrazione temporale 0,6008 / 0,2073 / 0,0060 | scartata: Brier peggio |
| dc (4.973) | 0,5719 / 0,1934 / 0,0077 | 0,5434 / 0,1825 / 0,0164 | +Elo/DC 0,5618 / 0,1896 / 0,0127 | scartata: ECE |
| | | | calibrazione temporale 0,5773 / 0,1959 / 0,0111 | scartata: tutto peggio |
| | | | derivata da 1X2 0,5506 / 0,1835 / 0,0147 | scartata solo per ECE (+0,007) |
| | | | derivata + Elo/DC 0,5453 / 0,1833 / 0,0154 | idem, la più vicina al mercato |
| DNB derivato (3.745, senza pareggio) | - | 0,5497 / 0,1858 / 0,0305 | 1X2 base 0,5577 / 0,1865 / 0,0238; +Elo/DC 0,5508 / 0,1862 / 0,0211 | calibrato (ECE sotto il mercato), non batte il mercato |

Nessuna variante batte il mercato. 1X2 a tre classi: modello 0,969, mercato 0,962 (Elo/DC non aiuta).

## Cosa è passato e cosa no
- **Passato: niente** con la regola stretta. La dc derivata dalla 1X2 migliora molto log loss (-0,021) e Brier (-0,010) in 5 fold su 5; l'ECE sale di 0,007. Con il bootstrap l'IC95 del delta ECE è [-0,005; +0,013]: non distinguibile dal caso, ma nemmeno migliore. Il gate del valutatore (tolleranza ECE 0,01) la farebbe passare.
- Elo/Dixon-Coles (online, parametri fissi): utile solo sulla dc (-0,010 log loss), nulla su h2h. Il modello già vede quote e medie.
- Calibrazione con coda temporale: non migliora (h2h) o peggiora (dc).
- DNB: nessun modello nuovo, derivato dalla 1X2; ben calibrato ma sotto il mercato.

## Attenzione
- Le differenze su h2h (~0,002) sono nel rumore: l'ordine delle colonne di `FilterMarketService._extract_mean_features` (iterazione su `set`) cambia a ogni processo e sposta log loss di ~0,001 e ECE di ~0,004 tra due run identiche. Il training di produzione non è riproducibile. Fix: `sorted(keys)`.
- Baseline ricostruita, non il pkl in produzione.

## Prossimo passo
1. Decisione: ECE come vincolo (stretto o tolleranza 0,01). Con tolleranza, promuovere come candidata la dc derivata (+Elo/DC) e servirla da `Market1x2Expert`, con h2h/dc coerenti per costruzione.
2. Rendere deterministico l'ordine delle colonne e rifare i confronti con più semi.
3. ROI/CLV sulle quote di chiusura prima di qualunque promozione; mettere Elo/DC nel serving solo se serve alla dc.
