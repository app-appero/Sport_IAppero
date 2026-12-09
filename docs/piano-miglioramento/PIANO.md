# Piano di miglioramento — Sport IApperò, Soccer-Oracle, Tennis-Oracle

Stato al 2026-12-07. Fonti: le quattro analisi in `analisi/` (calcio, tennis, app, abbonamenti). Gli agenti leggono questo file e la propria scheda in `agenti/`, non rianalizzano i repo.

## Cosa abbiamo scoperto
1. **Calcio**: i modelli nuovi vengono accettati con una validazione che mescola partite vecchie e nuove: i numeri sono più belli del vero. Su 1X2 nessun modello batte le quote. Goal/No Goal e cartellini sono fatti quasi solo di quote. Corner ritirati. Riaddestramento quotidiano senza controllo.
2. **Tennis**: il vincente batte di poco il mercato in prova (log loss 0,5567 contro 0,5591) ma in produzione perde (0,5630) perché 13 dati ATP arrivano a zero; calibrazione non applicata. Primo set e O/U game senza vantaggio (ROI −4/−6%).
3. **App**: base solida e design system già definito; mancano pagamenti, crash reporting e analytics, "Accedi con Apple".
4. **Abbonamenti**: mercato freemium a 5–25 €/mese; acquisto in-app obbligatorio su iPhone; **rischio Decreto Dignità** da far valutare a un avvocato prima di vendere o promuovere.
5. **Sicurezza**: credenziali finite nella storia git di ia_predict_soccer: **ruotate dall'utente il 2026-12-07**.

## Regola che vale per tutto
Nessun mercato nuovo e nessuna promozione senza il **banco di prova comune**: walk-forward (allena sul passato, verifica sul futuro), log loss, Brier, calibrazione, e ROI/CLV sulle quote di chiusura. Un modello passa solo se batte il modello in uso e, dove ci sono quote, il mercato.

## Fasi
### Fase 1 — Fondamenta (subito)
| # | Lavoro | Chi | Sforzo |
|---|---|---|---|
| 1 | ~~Ruotare le credenziali finite nella storia git~~ fatto (2026-12-07) | utente | S |
| 2 | Tennis: fine dello scostamento train/serve + calibratore in inferenza | tennis-vincente | S/M |
| 3 | Calcio: walk-forward come gate di promozione al posto della CV mescolata | valutatore | M |
| 4 | Calcio e tennis: rapporto per mercato contro il mercato, con ROI/CLV sulle chiusure | valutatore | S/M |
| 5 | App e BFF: crash reporting e analytics | app-tecnico | S |

### Fase 2 — Qualità per mercato (agenti, a rotazione)
Ordine per valore atteso:
- Calcio gol (U/O 2,5, GG/NG): xG mancante come vuoto e non zero, Dixon-Coles/Elo come esperti, soglie tarate sul ROI.
- Calcio esiti (1X2, doppia chance): coerenza tra 1X2, dc e U/O; Draw No Bet derivato.
- Calcio giocatori (marcatori, cartellini): formazioni SportAPI7.
- Tennis vincente: servizio, Elo per superficie, fatica; promozione solo con CLV.
- Mercati nuovi, prima quelli economici: doppia chance e DNB (S), risultato esatto da Poisson (M), tennis totale set e O/U con più linee (S).
- Riaddestramento settimanale o su evento invece che quotidiano.

### Fase 3 — Prodotto e ricavi
1. Parere legale (Decreto Dignità, GDPR) — utente.
2. Decisioni B01–B06 (gratis/pagamento, prezzi, canale) con le proposte in `analisi/abbonamenti.md`.
3. RevenueCat + acquisti in-app, piano sull'utente, paywall su `mobile/utils/access.ts`, "Accedi con Apple", link a privacy e termini.
4. Design su Canva: schermata paywall, onboarding, grafiche per gli store e social, con i colori di `analisi/app.md` e testi senza promesse di vincita.

### Fase 4 — Pannelli dei provider
I "siti dei provider" sono i pannelli interni di Soccer-Oracle e Tennis-Oracle (React, quasi solo tabelle): grafici, leggibilità e stile coerente con l'app.

## Agenti
| Agente | Ambito | Parte quando |
|---|---|---|
| valutatore | banco di prova comune; unico che propone promozioni | Fase 1, poi a ogni proposta |
| calcio-esiti | 1X2, doppia chance, DNB | Fase 2 |
| calcio-gol | U/O, GG/NG, risultato esatto, primo tempo | Fase 2 |
| calcio-giocatori | marcatori, cartellini giocatori | Fase 2 |
| calcio-disciplina | cartellini squadra, eventuale ritorno dei corner | Fase 2, dopo i primi tre |
| tennis-vincente | vincente incontro | Fase 1 |
| tennis-game-set | primo set, game, set, tie-break | Fase 2 |
| app-tecnico | crash reporting, store, pagamenti | Fase 1 e 3 |
| design-canva | grafiche e schermate dell'app, poi siti | Fase 3 |
| business | prezzi, paywall, testi conformi | Fase 3 |

## Regole per spendere pochi token
- Un agente parte solo con un compito preciso, non a ciclo continuo; massimo 2–3 insieme.
- Legge `PIANO.md` e la sua scheda `agenti/<nome>.md` (una pagina: stato, numeri attuali, prossimo passo), poi solo i file del suo ambito.
- A fine compito aggiorna la sua scheda e consegna un rapporto di massimo 300 parole.
- Esperimenti sui dati già a DB o sui dump; nessuna chiamata a pagamento ai provider.
- Modello economico per analisi ed esperimenti; quello più forte solo per decisioni difficili.
