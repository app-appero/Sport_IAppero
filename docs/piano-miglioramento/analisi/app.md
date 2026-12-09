# Analisi app — Sport_IAppero (main 1dde4bb, 2026-12-07)

Sola lettura; UX dedotta da codice, test e commit, non dall'uso dell'app.

## Dal 17/11
BFF allineato al dettaglio partita reale (0aea259, f28e867, 8cc97fc, f0e43f1); badge "Scelta del modello" (b318f7b). ROADMAP non aggiornata: P1 dettaglio calcio quasi chiuso, A07 privacy già presente (`backend/app/main.py:68`, `backend/app/legal/privacy_text.py`).

## Architettura
BFF FastAPI: `backend/app/providers/{soccer,tennis}`, `services/registry.py`, cache e breaker (`services/cache.py`); route in `backend/app/api/v1/`. App Expo: `mobile/services/api.ts`, React Query `hooks/queries.ts`. Mercati: calcio 1X2, O/U 1,5/2,5/3,5, GG/NG, doppia chance, cartellini, marcatori, gialli; tennis vincente, primo set, totale game, O/U game (`mobile/constants/markets.ts`).

## Schermate
Home con selettore sport, `event/[id]`, `prediction/[id]`, storico/ledger, profilo (Google, uscita, cancellazione), `admin/users`. Punti deboli: `TEXT_SCALE=0.88`, etichette tagliate su Android (`_layout.tsx` ~78), poche `accessibilityLabel`, ospiti bloccati su oggi e futuro (`utils/access.ts:1-11`: punto naturale per la paywall).

## Design system (base per Canva)
- Sfondo #000000, card #0F0F0F, linee #262626, track #1B1B1B, testo #F4F4F4, secondario #9B9B9B.
- Brand ciano #00E5FF; calcio #1FDC7C (#12B862); tennis #FFD60A (#E8B800); basket #FF8A3D (non usato).
- Esiti: vinto #2F9E44, perso #C23B3B, avviso #E6B84D.
- Font Bebas Neue (titoli), DM Sans 400/500/700. Raggi 8/14/20/pill; spaziature 5/8/14/20/28.
- Asset `mobile/assets/images/`: icon, logo, logo-mark, logo-wordmark, splash-icon, favicon, android-icon-*. Componenti: EventCard, PredictionCard, ProbabilityRing, ConfidenceBar, MarketBoard, SportRail, DayScroller, FilterChips, BrandHeader, LockIcon.
- Tono: italiano sobrio, "stima del modello e non garanzia". Incoerenza: splash nera ma `brand.ts` parla di splash chiara.

## Utenti e abbonamenti
Solo Google (`POST /auth/google`, JWT 30 giorni). Ruoli user/admin/super_admin; permesso `free_access` già previsto (`backend/app/auth/roles.py:18`). Nessun pagamento, paywall o prova gratuita. Decisioni aperte B01–B06 (`Sport_IAppero-documentazione-v2/docs/09_ROADMAP_E_TASK.md:119-121`): cosa è gratis, piani e prezzi, canale di pagamento, soglie di avvio (≥300 tip chiuse, ROI live ≥ −2%), testi legali, riconoscimento account pagante. Su iOS serve "Accedi con Apple".

## Store
`com.appero.sportiappero`, versione 1.2.1, versionCode 8; iOS senza buildNumber; niente `infoPlist`, niente profilo submit in `eas.json`; niente crash reporting né analytics; termini di servizio non trovati.

## Top 5
1. Rotazione credenziali (P0, repo ia_predict_soccer) — alto, S.
2. Modello di abbonamento: decisioni B01–B06, piano sull'utente, acquisti (RevenueCat + IAP), paywall su `utils/access.ts` — alto, M.
3. Crash reporting e analytics (app e BFF) — alto, S.
4. Store e iOS: buildNumber, permessi, submit, Accedi con Apple, link privacy/termini — medio, M.
5. Accessibilità e leggibilità, palette e logo unificati — medio, M.
