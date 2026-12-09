import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrandHeader } from '@/components/BrandHeader';
import { DayScroller } from '@/components/DayScroller';
import { DayStatsPanel } from '@/components/DayStatsPanel';
import { EmptyState } from '@/components/EmptyState';
import { EventCard } from '@/components/EventCard';
import { EventCardSkeleton } from '@/components/EventCardSkeleton';
import { OfflineBanner } from '@/components/OfflineBanner';
import { FilterSheet, type SheetSection } from '@/components/FilterSheet';
import { MarketGroupBar } from '@/components/MarketGroupBar';
import { SignInSheet } from '@/components/SignInSheet';
import { LockIcon } from '@/components/LockIcon';
import { ProfileButton } from '@/components/ProfileButton';
import { ProviderWarning } from '@/components/ProviderWarning';
import { SPORTS, SportRail, type SportId } from '@/components/SportRail';
import { SportThemeProvider } from '@/components/SportTheme';
import { fonts, fs, paletteFor, radii, spacing } from '@/constants/theme';
import { useIsGuest } from '@/hooks/auth';
import { useProviderHealth, useSportPredictions } from '@/hooks/queries';
import { useOnline } from '@/hooks/useOnline';
import { usePersistedBoolean } from '@/hooks/usePersistedBoolean';
import type { FeedItem } from '@/types/api';
import { isLockedDay } from '@/utils/access';
import {
  countLine,
  countWith,
  dayLabel,
  filterDayEvents,
  phaseBreakdown,
  preferredMarketOf,
  type DayFilters,
} from '@/utils/dayFilters';
import { DECISION_FILTERS, decisionHint, type DecisionFilter } from '@/utils/decisionFilter';
import { buildDayRows, type DayRow, type ListPhase } from '@/utils/dayOrder';
import { buildDayStats } from '@/utils/dayStats';
import { todayKey } from '@/utils/dates';
import { formatApiError } from '@/utils/formatApiError';
import { offlineBannerText } from '@/utils/staleness';

const PHASE_OPTIONS: { label: string; value: ListPhase }[] = [
  { label: 'Tutte', value: 'all' },
  { label: 'In corso', value: 'live' },
  { label: 'Prossime', value: 'upcoming' },
  { label: 'Finite', value: 'done' },
];

const SPORT_COPY: Record<SportId, { emptyHint: string }> = {
  football: {
    emptyHint: 'Nessuna partita per la giornata selezionata.',
  },
  tennis: {
    emptyHint: 'Nessuna prediction tennis per questa giornata.',
  },
};

type Props = {
  /** Initial sport when embedding a fixed tab; omit for dropdown-driven browse. */
  initialSport?: SportId;
  showSportDropdown?: boolean;
};

export function SportScreen({
  initialSport = 'football',
  showSportDropdown = true,
}: Props) {
  const router = useRouter();
  const [sport, setSport] = useState<SportId>(initialSport);
  const [date, setDate] = useState(todayKey());
  const [market, setMarket] = useState<string | undefined>(undefined);
  const [competitionId, setCompetitionId] = useState<string | undefined>(undefined);
  const [phase, setPhase] = useState<ListPhase>('all');
  const [decision, setDecision] = useState<DecisionFilter>('all');
  const [sheetOpen, setSheetOpen] = useState(false);

  // Statistica giornata: nascosta di partenza, così le card sono in prima vista; si accende dal
  // pannello dei filtri e la scelta resta su questo dispositivo.
  const [statsVisible, toggleStats] = usePersistedBoolean('ui.dayStats.visible', false);

  // Guests see past days freely; today and the future are limited and invite to sign in.
  const guest = useIsGuest();
  const locked = guest && isLockedDay(date, todayKey());
  const [inviteOpen, setInviteOpen] = useState(false);
  const invite = () => setInviteOpen(true);

  const health = useProviderHealth();
  // Day feed without market/competition filters — chips and hero picks filter client-side
  // so tournament/league chips only list competitions that have matches that day.
  // No limit: BFF returns every predicted match for the selected calendar day.
  const query = useSportPredictions(sport, {
    date,
  });
  const online = useOnline();
  const offlineText = offlineBannerText(online, Boolean(query.data), query.dataUpdatedAt);
  // Previous day's list kept on screen while the new one loads.
  const showingPrevious = query.isPlaceholderData;
  const providerHealth = health.data?.[sport];
  const copy = SPORT_COPY[sport];
  const colors = paletteFor(sport);

  const dayEvents: FeedItem[] = useMemo(() => {
    const byEvent = new Map<string, FeedItem>();
    for (const pred of query.data?.items ?? []) {
      const key = pred.event.id;
      const existing = byEvent.get(key);
      if (!existing) {
        byEvent.set(key, {
          event: pred.event,
          predictions: [pred],
          sport: String(pred.sport),
        });
      } else {
        existing.predictions.push(pred);
      }
    }
    return Array.from(byEvent.values());
  }, [query.data?.items]);

  const competitionOptions = useMemo(() => {
    const opts: { label: string; value: string | undefined }[] = [
      { label: sport === 'tennis' ? 'Tutti i tornei' : 'Tutti i campionati', value: undefined },
    ];
    const seen = new Set<string>();
    for (const item of dayEvents) {
      const c = item.event.competition;
      if (!c) continue;
      const key = c.id || c.name;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      opts.push({ label: c.name, value: key });
    }
    return opts;
  }, [dayEvents, sport]);

  // Full-day stats (not narrowed by market/competition chips).
  const dayStats = useMemo(
    () => buildDayStats(dayEvents, { date }),
    [dayEvents, date],
  );

  useEffect(() => {
    if (!competitionId) return;
    const stillThere = competitionOptions.some((o) => o.value === competitionId);
    if (!stillThere) setCompetitionId(undefined);
  }, [competitionId, competitionOptions]);

  const filters: DayFilters = useMemo(
    () => ({ competitionId, phase, decision, market }),
    [competitionId, phase, decision, market],
  );
  const today = todayKey();
  const events: FeedItem[] = useMemo(
    () => filterDayEvents(sport, dayEvents, filters, today),
    [sport, dayEvents, filters, today],
  );
  const countFor = (change: Partial<DayFilters>) => countWith(sport, dayEvents, filters, change, today);

  // Open and live matches by kickoff time, then a "Finite" divider and the finished ones, also by time.
  const rows: DayRow[] = useMemo(() => buildDayRows(events, todayKey()), [events]);

  const filtersActive = Boolean(
    market || competitionId || phase !== 'all' || decision !== 'all' || date !== todayKey(),
  );

  const clearFilters = () => {
    setDate(todayKey());
    setMarket(undefined);
    setCompetitionId(undefined);
    setPhase('all');
    setDecision('all');
  };

  const onDateChange = (next: string) => {
    setDate(next);
    // Competition chips are day-scoped; keep a stale league and past days look empty.
    setCompetitionId(undefined);
  };

  const onSportChange = (next: SportId) => {
    setSport(next);
    setMarket(undefined);
    setCompetitionId(undefined);
    setPhase('all');
    setDecision('all');
  };

  // Riepilogo della barra in cima: cosa si sta guardando e quante partite restano.
  const sportLabel = SPORTS.find((s) => s.value === sport)?.label ?? sport;
  const competitionLabel = competitionOptions.find((o) => o.value && o.value === competitionId)?.label;
  const phaseLabel = phase === 'all' ? undefined : PHASE_OPTIONS.find((o) => o.value === phase)?.label;
  const decisionLabel = decision === 'all' ? undefined : DECISION_FILTERS.find((o) => o.value === decision)?.label;
  const summaryTitle = [sportLabel, dayLabel(date, today), competitionLabel, phaseLabel, decisionLabel]
    .filter(Boolean)
    .join(' · ');
  const summaryLine = query.isLoading
    ? 'Caricamento…'
    : dayEvents.length === 0
      ? 'Nessuna partita in questa giornata'
      : countLine(events.length, phaseBreakdown(events, today));
  const activeCount = [competitionId, phaseLabel, decisionLabel].filter(Boolean).length;

  const liveCount = countFor({ phase: 'live' });
  const sheetSections: SheetSection[] = [
    {
      title: 'Quando',
      options: PHASE_OPTIONS.map((o) => ({
        key: o.value,
        label: o.label,
        count: countFor({ phase: o.value }),
        selected: phase === o.value,
        onPress: () => setPhase(o.value),
      })),
      note: liveCount === 0 && phase !== 'live' ? 'In corso: nessuna partita adesso con questi filtri.' : undefined,
    },
    ...(competitionOptions.length > 1
      ? [
          {
            title: sport === 'tennis' ? 'Torneo' : 'Campionato',
            options: competitionOptions.map((o) => ({
              key: o.value ?? 'all',
              label: o.value ? o.label : 'Tutti',
              count: countFor({ competitionId: o.value }),
              selected: competitionId === o.value,
              onPress: () => setCompetitionId(o.value),
            })),
          },
        ]
      : []),
    {
      title: 'Scelta del modello',
      options: DECISION_FILTERS.map((o) => ({
        key: o.value,
        label: o.label,
        count: countFor({ decision: o.value }),
        selected: decision === o.value,
        onPress: () => setDecision(o.value),
      })),
      note: decisionHint('all'),
    },
  ];

  const openEvent = (item: FeedItem) => {
    // Do not seed day-shaped predictions: event detail must fetch match
    // boards (1x2 / both OU sides) + EV from the provider.
    router.push({
      pathname: '/event/[id]',
      params: {
        id: item.event.id,
        sport,
        date,
        ...(decision === 'all' ? {} : { decision }),
      },
    });
  };

  return (
    <SportThemeProvider sport={sport}>
    <View style={[styles.root, { backgroundColor: colors.surface }]}>
      <LinearGradient
        colors={[...colors.gradient]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <BrandHeader />
<View style={styles.brandActions}>
            <Pressable
              onPress={() => router.push({ pathname: '/storico', params: { sport } })}
              style={[styles.historyBtn, { borderColor: colors.line, backgroundColor: colors.surfaceElevated }]}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Apri storico"
            >
              <Text style={[styles.historyText, { color: colors.ink }]} maxFontSizeMultiplier={1.2}>
                Storico
              </Text>
            </Pressable>
            <ProfileButton />
          </View>
          </View>
          <Pressable
            onPress={() => setSheetOpen(true)}
            style={[styles.summary, { borderColor: colors.line, backgroundColor: colors.surfaceElevated }]}
            accessibilityRole="button"
            accessibilityLabel={`Filtri: ${summaryTitle}. ${summaryLine}. Tocca per cambiare.`}
          >
            <View style={[styles.summaryDot, { backgroundColor: colors.accent }]} />
            <View style={styles.summaryText}>
              <Text style={[styles.summaryTitle, { color: colors.ink }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                {summaryTitle}
              </Text>
              <Text style={[styles.summaryLine, { color: colors.inkMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                {summaryLine}
              </Text>
            </View>
            <View style={[styles.summaryBtn, { backgroundColor: colors.accent }]}>
              <Text style={[styles.summaryBtnText, { color: colors.onAccent }]} maxFontSizeMultiplier={1.2}>
                {activeCount > 0 ? `Filtra · ${activeCount}` : 'Filtra'}
              </Text>
              {locked ? <LockIcon size={11} color={colors.onAccent} /> : null}
            </View>
          </Pressable>
          <ProviderWarning status={providerHealth?.status} provider={providerHealth?.provider} />
          <OfflineBanner text={offlineText} />
        </View>
        {showingPrevious ? (
          <View
            style={[styles.progress, { backgroundColor: colors.track }]}
            accessibilityRole="progressbar"
            accessibilityLabel="Aggiornamento in corso"
          >
            <View style={[styles.progressFill, { backgroundColor: colors.accent }]} />
          </View>
        ) : null}

        <View style={styles.body}>
        {query.isLoading ? (
          <EventCardSkeleton count={5} />
        ) : !query.data && !online ? (
          <View style={styles.emptyPad}>
            <EmptyState
              tone="error"
              title="Sei offline"
              subtitle="Nessun dato salvato per questo giorno. Riconnettiti e riprova."
              actionLabel="Riprova"
              onAction={() => query.refetch()}
            />
          </View>
        ) : query.isError && !query.data ? (
          <View style={styles.emptyPad}>
            <EmptyState
              tone="error"
              title="Impossibile caricare le predizioni"
              subtitle={formatApiError(query.error)}
              actionLabel="Riprova"
              onAction={() => query.refetch()}
            />
          </View>
        ) : (
          <FlatList
            style={styles.fill}
            data={rows}
            keyExtractor={(row) => (row.kind === 'divider' ? 'divider-finished' : row.item.event.id)}
            contentContainerStyle={[styles.list, showingPrevious && styles.dimmed]}
            ListHeaderComponent={
              !locked && statsVisible && dayStats.events > 0 ? <DayStatsPanel stats={dayStats} sport={sport} /> : undefined
            }
            refreshControl={
              <RefreshControl
                refreshing={query.isRefetching}
                onRefresh={() => {
                  void query.refetch();
                }}
                tintColor={colors.accent}
              />
            }
            ListEmptyComponent={
              <EmptyState
                tone={
                  providerHealth?.status && providerHealth.status !== 'ok' ? 'degraded' : 'empty'
                }
                title={filtersActive ? 'Nessun risultato per questi filtri' : 'Nessuna partita'}
                subtitle={
                  filtersActive
                    ? 'I dati si sono aggiornati e con questi filtri non resta nessuna partita.'
                    : copy.emptyHint
                }
                actionLabel={filtersActive ? 'Azzera filtri' : undefined}
                onAction={filtersActive ? clearFilters : undefined}
              />
            }
            renderItem={({ item: row, index }) =>
              row.kind === 'divider' ? (
                <Text
                  style={[styles.finishedDivider, { color: colors.inkMuted, borderTopColor: colors.line }]}
                  accessibilityRole="header"
                  maxFontSizeMultiplier={1.2}
                >
                  Finite · {row.count}
                </Text>
              ) : (
                <EventCard
                  item={row.item}
                  index={index}
                  preferredMarket={preferredMarketOf(market)}
                  selectedDate={date}
                  locked={locked}
                  onPress={locked ? invite : () => openEvent(row.item)}
                />
              )
            }
          />
        )}
        </View>

        {locked ? (
          <Pressable
            onPress={invite}
            style={[styles.guestBar, { backgroundColor: colors.accent }]}
            accessibilityRole="button"
            accessibilityLabel="Accedi con Google"
          >
            <LockIcon size={14} color={colors.onAccent} />
            <Text style={[styles.guestBarText, { color: colors.onAccent }]} maxFontSizeMultiplier={1.2}>
              Accedi per sbloccare tutto
            </Text>
          </Pressable>
        ) : null}

        {dayEvents.length > 0 ? (
          <MarketGroupBar
            sport={sport}
            value={market}
            onChange={setMarket}
            countFor={(next) => countFor({ market: next })}
          />
        ) : null}
      </SafeAreaView>
      <FilterSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        top={
          <View style={styles.sheetTop}>
            {showSportDropdown ? <SportRail value={sport} onChange={onSportChange} /> : null}
            <DayScroller value={date} onChange={onDateChange} />
          </View>
        }
        sections={sheetSections}
        bottom={
          dayStats.events > 0 ? (
            <Pressable
              onPress={locked ? invite : toggleStats}
              style={[styles.statsRow, { borderColor: colors.line }]}
              accessibilityRole="switch"
              accessibilityState={{ checked: !locked && statsVisible }}
              accessibilityLabel={locked ? 'Statistica giornata, accedi per vederla' : 'Statistica giornata in cima alla lista'}
            >
              <Text style={[styles.statsRowText, { color: colors.ink }]} maxFontSizeMultiplier={1.3}>
                Statistica giornata in cima alla lista
              </Text>
              {locked ? (
                <LockIcon size={12} color={colors.inkMuted} />
              ) : (
                <Text style={[styles.statsRowState, { color: statsVisible ? colors.accentText : colors.inkMuted }]} maxFontSizeMultiplier={1.3}>
                  {statsVisible ? 'Sì' : 'No'}
                </Text>
              )}
            </Pressable>
          ) : null
        }
        resultCount={events.length}
        onReset={filtersActive ? clearFilters : undefined}
      />
      <SignInSheet visible={inviteOpen} onClose={() => setInviteOpen(false)} />
    </View>
    </SportThemeProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safe: { flex: 1 },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    gap: 6,
  },
  body: { flex: 1, minHeight: 0 },
  fill: { flex: 1 },
  list: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.md,
  },
  brandActions: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 0 },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  historyBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyText: { fontFamily: fonts.bodyBold, fontSize: fs(13) },
  dimmed: { opacity: 0.4 },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    marginTop: 4,
  },
  summaryDot: { width: 10, height: 10, borderRadius: 5 },
  summaryText: { flex: 1, minWidth: 0, gap: 1 },
  summaryTitle: { fontFamily: fonts.bodyBold, fontSize: fs(15) },
  summaryLine: { fontFamily: fonts.body, fontSize: fs(12) },
  summaryBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: radii.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryBtnText: { fontFamily: fonts.bodyBold, fontSize: fs(13) },
  sheetTop: { gap: spacing.sm },
  statsRow: {
    minHeight: 48,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  statsRowText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: fs(14) },
  statsRowState: { fontFamily: fonts.bodyBold, fontSize: fs(14) },
  guestBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 46,
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
    borderRadius: radii.md,
  },
  guestBarText: { fontFamily: fonts.bodyBold, fontSize: fs(14) },
  finishedDivider: {
    fontFamily: fonts.bodyBold,
    fontSize: fs(12),
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  progress: { height: 3, overflow: 'hidden' },
  progressFill: { height: 3, width: '40%' },
  emptyPad: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
});
