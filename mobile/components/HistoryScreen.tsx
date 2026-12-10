import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState } from '@/components/EmptyState';
import { EventCardSkeleton } from '@/components/EventCardSkeleton';
import { FilterChips } from '@/components/FilterChips';
import { FilterSheet } from '@/components/FilterSheet';
import { OfflineBanner } from '@/components/OfflineBanner';
import { SPORTS, type SportId } from '@/components/SportRail';
import { SportThemeProvider, useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { marketLabel, marketsForSport } from '@/constants/markets';
import { fonts, radii, spacing, type Palette, fs } from '@/constants/theme';
import {
  useHistoryBreakdown,
  useHistoryHits,
  useHistoryPeriodTotals,
  useHistoryPredictions,
  useHistoryStats,
} from '@/hooks/queries';
import { marketCount } from '@/utils/historyCounts';
import { useOnline } from '@/hooks/useOnline';
import type {
  HistoryBreakdownCompetition,
  HistoryCounts,
  HistoryPrediction,
  SettlementStatus,
} from '@/types/api';
import { formatApiError } from '@/utils/formatApiError';
import { hitMarketLabel, hitPickLine } from '@/utils/hitMarkets';
import {
  STATUS_LABEL,
  barShares,
  decidedLine,
  entityLine,
  excludedNote,
  formatKickoffDay,
  formatRate,
  groupsByMarket,
  marketsLine,
  othersLine,
  visibleEntities,
} from '@/utils/history';
import { PERIOD_OPTIONS, periodFrom, periodLabel, romeToday, type PeriodId } from '@/utils/period';
import { offlineBannerText } from '@/utils/staleness';
import { selectionLabel } from '@/utils/selectionLabel';
import { formatDecimal } from '@/utils/numbers';

const STATUS_FILTERS: { label: string; value: string | undefined }[] = [
  { label: 'Tutte', value: undefined },
  { label: 'Prese', value: 'won' },
  { label: 'Perse', value: 'lost' },
  { label: 'Annullate', value: 'void' },
  { label: 'In attesa', value: 'pending' },
];

/** Official-ledger history: rate with declared denominator, per-market groups, full list. */
export function HistoryScreen({ initialSport = 'football' }: { initialSport?: SportId }) {
  const [sport, setSport] = useState<SportId>(initialSport);
  return (
    <SportThemeProvider sport={sport}>
      <HistoryBody sport={sport} onSportChange={setSport} />
    </SportThemeProvider>
  );
}

function HistoryBody({
  sport,
  onSportChange,
}: {
  sport: SportId;
  onSportChange: (sport: SportId) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [market, setMarket] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [period, setPeriod] = useState<PeriodId>('all');
  const [league, setLeague] = useState<string | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const colors = useSportPalette();
  const online = useOnline();

  const from = useMemo(() => periodFrom(period, romeToday()), [period]);
  const stats = useHistoryStats({ sport, market, from });
  const breakdown = useHistoryBreakdown({ sport, market, from });
  const hits = useHistoryHits({ sport, from });
  const list = useHistoryPredictions({ sport, market, status, from });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);

  const offlineText = offlineBannerText(online, Boolean(stats.data), stats.dataUpdatedAt);
  const updating = stats.isPlaceholderData || list.isPlaceholderData;

  const sportLabel = SPORTS.find((x) => x.value === sport)?.label ?? sport;
  const marketOptions = marketsForSport(sport);
  // Numeri del pannello: chiesti solo a pannello aperto, con le query già in cache quando ci sono.
  const periodTotals = useHistoryPeriodTotals({
    sport,
    market,
    periods: PERIOD_OPTIONS.map((o) => ({ value: o.value, from: periodFrom(o.value, romeToday()) })),
    enabled: sheetOpen,
  });
  const allMarkets = useHistoryStats({ sport, from, enabled: sheetOpen });
  const marketGroups = allMarkets.data?.groups;
  const marketName = market ? marketOptions.find((o) => o.value === market)?.label : undefined;
  const summaryTitle = [sportLabel, periodLabel(period), marketName].filter(Boolean).join(' · ');
  const summaryLine = stats.data
    ? `${stats.data.totals.decided} previsioni decise${stats.data.totals.pending > 0 ? ` · ${stats.data.totals.pending} in attesa` : ''}`
    : stats.isLoading
      ? 'Caricamento…'
      : 'Storico';
  const activeCount = [period !== 'all', Boolean(market)].filter(Boolean).length;
  const changeSport = (next: SportId) => {
    onSportChange(next);
    setMarket(undefined);
    setStatus(undefined);
  };

  const header = (
    <View style={styles.header}>
      <Pressable
        onPress={() => setSheetOpen(true)}
        style={styles.summary}
        accessibilityRole="button"
        accessibilityLabel={`Filtri storico: ${summaryTitle}. ${summaryLine}. Tocca per cambiare.`}
      >
        <View style={[styles.summaryDot, { backgroundColor: colors.accent }]} />
        <View style={styles.summaryText}>
          <Text style={styles.summaryTitle} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {summaryTitle}
          </Text>
          <Text style={styles.summaryLine} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {summaryLine}
          </Text>
        </View>
        <View style={[styles.summaryBtn, { backgroundColor: colors.accent }]}>
          <Text style={[styles.summaryBtnText, { color: colors.onAccent }]} maxFontSizeMultiplier={1.2}>
            {activeCount > 0 ? `Filtra · ${activeCount}` : 'Filtra'}
          </Text>
        </View>
      </Pressable>
      <OfflineBanner text={offlineText} />
      {stats.data ? (
        <>
          <Hero counts={stats.data.totals} sport={sport} period={period} />
          <Text style={styles.note}>
            Storico delle sole previsioni PLAY del modello: le altre non sono contate. La percentuale conta solo prese e perse; annullate e in attesa non sono sconfitte.
            {excludedNote(stats.data.excluded_not_pre_match)
              ? ` ${excludedNote(stats.data.excluded_not_pre_match)}`
              : ''}
          </Text>
          {stats.data.by_type && stats.data.by_type.length > 0 ? (
            <>
              <Text style={styles.section}>Per tipologia</Text>
              {stats.data.by_type.map((t) => (
                <GroupCard key={`${t.sport}-${t.type}`} title={t.label} counts={t} />
              ))}
            </>
          ) : stats.data.groups.length > 0 ? (
            <>
              <Text style={styles.section}>Per mercato</Text>
              {groupsByMarket(stats.data.groups).map((g) => (
                <GroupCard key={g.market} title={marketLabel(g.market)} counts={g} />
              ))}
            </>
          ) : null}
          {hits.data && hits.data.items.length > 0 ? (
            <>
              <Text style={styles.section}>Colpi presi</Text>
              <Text style={styles.note}>
                Risultato esatto, marcatori e cartellini giocatore: nessuna percentuale di successo, solo i colpi andati a segno.
              </Text>
              {hits.data.items.map((h) => (
                <View key={h.revision_id} style={styles.group}>
                  <View style={styles.groupHead}>
                    <Text style={styles.groupTitle} numberOfLines={1}>
                      {hitMarketLabel(h.market)}
                    </Text>
                    <Text style={styles.rowMeta}>{formatKickoffDay(h.kickoff_at)}</Text>
                  </View>
                  <Text style={styles.groupSub}>{h.event_name ?? `Partita ${h.event_id}`}</Text>
                  <Text style={styles.groupSub}>{hitPickLine(h.selection, h.probability)}</Text>
                </View>
              ))}
            </>
          ) : null}
          {breakdown.data && breakdown.data.competitions.length > 0 ? (
            <>
              <Text style={styles.section}>Per campionato</Text>
              <Text style={styles.note}>
                Squadre e giocatori coinvolti nelle previsioni, dal più preso. Ogni previsione conta per entrambe le parti della partita; sotto, i tipi di evento per percentuale.
              </Text>
              <FilterChips
                options={breakdown.data.competitions.map((c) => ({ label: c.competition, value: c.competition }))}
                value={selectedLeague(breakdown.data.competitions, league)?.competition}
                onChange={setLeague}
                accessibilityLabel="Campionato"
              />
              {(() => {
                const current = selectedLeague(breakdown.data.competitions, league);
                return current ? <CompetitionCard key={current.competition} competition={current} /> : null;
              })()}
            </>
          ) : null}
        </>
      ) : null}
      <Text style={styles.section}>Elenco</Text>
      <FilterChips
        options={STATUS_FILTERS}
        value={status}
        onChange={setStatus}
        accessibilityLabel="Filtro stato"
      />
    </View>
  );

  if (stats.isLoading) {
    return (
      <SafeAreaView style={styles.root} edges={['bottom']}>
        <EventCardSkeleton count={4} />
      </SafeAreaView>
    );
  }

  if (!stats.data) {
    return (
      <SafeAreaView style={styles.root} edges={['bottom']}>
        <View style={styles.pad}>
          {!online ? (
            <EmptyState
              tone="error"
              title="Sei offline"
              subtitle="Nessun dato salvato per lo storico. Riconnettiti e riprova."
              actionLabel="Riprova"
              onAction={() => stats.refetch()}
            />
          ) : (
            <EmptyState
              tone="error"
              title="Storico non disponibile"
              subtitle={formatApiError(stats.error)}
              actionLabel="Riprova"
              onAction={() => stats.refetch()}
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['bottom']}>
      <FlatList
        data={rows}
        keyExtractor={(item) => String(item.revision_id)}
        contentContainerStyle={[styles.content, updating && styles.dimmed]}
        ListHeaderComponent={header}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) list.fetchNextPage();
        }}
        ListFooterComponent={
          rows.length === 0 ? undefined : list.isFetchingNextPage ? (
            <Text style={styles.listEnd}>Carico altre predizioni…</Text>
          ) : list.hasNextPage ? undefined : (
            <Text style={styles.listEnd}>
              Fine dell&apos;elenco · {rows.length} {rows.length === 1 ? 'predizione' : 'predizioni'}
            </Text>
          )
        }
        ListEmptyComponent={
          list.isLoading ? (
            <EventCardSkeleton count={3} />
          ) : (
            <EmptyState
              title={status || market || from ? 'Nessuna predizione con questi filtri' : 'Ancora nessuna predizione'}
              subtitle={
                status || market || from
                  ? 'Prova a cambiare mercato, stato o periodo.'
                  : 'Lo storico si riempie man mano che le predizioni ufficiali vengono registrate.'
              }
              actionLabel={status || market || from ? 'Azzera filtri' : undefined}
              onAction={
                status || market || from
                  ? () => {
                      setMarket(undefined);
                      setStatus(undefined);
                      setPeriod('all');
                    }
                  : undefined
              }
            />
          )
        }
        renderItem={({ item }) => <Row item={item} />}
      />
      <View style={styles.footer}>
        <Text style={styles.footText}>
          Solo previsioni PLAY del modello, ufficiali e registrate prima del calcio d&apos;inizio.
        </Text>
      </View>
      <FilterSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        sections={[
          {
            title: 'Sport',
            options: SPORTS.map((o) => ({
              key: o.value,
              label: o.label,
              selected: sport === o.value,
              onPress: () => changeSport(o.value),
            })),
          },
          {
            title: 'Periodo',
            options: PERIOD_OPTIONS.map((o) => ({
              key: o.value,
              label: o.label,
              count: periodTotals[o.value],
              selected: period === o.value,
              onPress: () => setPeriod(o.value),
            })),
          },
          {
            title: 'Mercato',
            options: marketOptions.map((o) => ({
              key: o.value ?? 'all',
              label: o.label,
              count: marketGroups ? marketCount(marketGroups, o.value) : undefined,
              selected: market === o.value,
              onPress: () => setMarket(o.value),
            })),
            note: 'I numeri sono le previsioni registrate nel periodo scelto; a zero l’opzione è spenta.',
          },
        ]}
        resultCount={stats.data?.totals.total ?? 0}
        unit={{ one: 'previsione', many: 'previsioni' }}
        applyLabel={stats.data ? undefined : 'Mostra lo storico'}
        onReset={
          activeCount > 0
            ? () => {
                setPeriod('all');
                setMarket(undefined);
              }
            : undefined
        }
      />
    </SafeAreaView>
  );
}

const STATUS_COLOR: Record<SettlementStatus, keyof Palette> = {
  won: 'hitBadge',
  lost: 'missBadge',
  void: 'inkMuted',
  pending: 'warning',
  not_placed: 'inkMuted',
  unknown: 'inkMuted',
};

function Hero({
  counts,
  sport,
  period,
}: {
  counts: HistoryCounts;
  sport: SportId;
  period: PeriodId;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const sportLabel = SPORTS.find((x) => x.value === sport)?.label ?? sport;
  const shares = barShares(counts);
  const others = othersLine(counts);
  return (
    <View style={styles.hero} accessible accessibilityLabel={`Storico: ${formatRate(counts.win_rate)}, ${decidedLine(counts)}`}>
      <Text style={styles.kicker}>{`${sportLabel} · solo previsioni PLAY${period === 'all' ? '' : ` · ${periodLabel(period).toLowerCase()}`}`}</Text>
      <Text style={styles.big}>{formatRate(counts.win_rate)}</Text>
      <Text style={styles.sub}>{decidedLine(counts)}</Text>
      {shares.length > 0 ? (
        <View style={styles.stack}>
          {shares.map((s) => (
            <View
              key={s.status}
              style={{ flex: s.share, backgroundColor: colors[STATUS_COLOR[s.status]] as string }}
            />
          ))}
        </View>
      ) : null}
      <View style={styles.legend}>
        <Legend label="Prese" value={counts.won} color={colors.hitBadge} />
        <Legend label="Perse" value={counts.lost} color={colors.missBadge} />
      </View>
      {others ? <Text style={styles.sub}>{others}</Text> : null}
    </View>
  );
}

function Legend({ label, value, color }: { label: string; value: number; color: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.legendItem}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
      <Text style={styles.legendValue}>{value}</Text>
    </View>
  );
}

function GroupCard({ title, counts }: { title: string; counts: HistoryCounts }) {
  const styles = useThemedStyles(makeStyles);
  const others = othersLine(counts);
  return (
    <View style={styles.group}>
      <View style={styles.groupHead}>
        <Text style={styles.groupTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={[styles.groupRate, counts.win_rate == null && styles.groupRateNa]}>
          {formatRate(counts.win_rate)}
        </Text>
      </View>
      <Text style={styles.groupSub}>
        {decidedLine(counts)}
        {others ? ` · ${others}` : ''}
      </Text>
    </View>
  );
}

/** The tab shown: the chosen league, or the first one (most "prese") when none is chosen or it is gone. */
function selectedLeague(
  competitions: HistoryBreakdownCompetition[],
  chosen: string | undefined,
): HistoryBreakdownCompetition | undefined {
  return competitions.find((c) => c.competition === chosen) ?? competitions[0];
}

function CompetitionCard({ competition }: { competition: HistoryBreakdownCompetition }) {
  const styles = useThemedStyles(makeStyles);
  const [expanded, setExpanded] = useState(false);
  const shown = visibleEntities(competition.entities, expanded);
  const hidden = competition.entities.length - shown.length;
  return (
    <View style={styles.group}>
      <View style={styles.groupHead}>
        <Text style={styles.groupTitle} numberOfLines={1}>
          {competition.competition}
        </Text>
        <Text style={[styles.groupRate, competition.win_rate == null && styles.groupRateNa]}>
          {formatRate(competition.win_rate)}
        </Text>
      </View>
      <Text style={styles.groupSub}>{decidedLine(competition)}</Text>
      {shown.map((e) => {
        const markets = marketsLine(e.markets, marketLabel);
        return (
          <View key={e.name} style={styles.entity}>
            <View style={styles.groupHead}>
              <Text style={styles.entityName} numberOfLines={1}>
                {e.name}
              </Text>
              <Text style={styles.entityRate}>{e.decided > 0 ? formatRate(e.win_rate) : 'n.d.'}</Text>
            </View>
            <Text style={styles.groupSub}>{entityLine(e)}</Text>
            {markets ? <Text style={styles.entityMarkets}>{markets}</Text> : null}
          </View>
        );
      })}
      {hidden > 0 || expanded ? (
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          style={styles.more}
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Mostra meno' : `Mostra tutte le ${competition.entities.length}`}
        >
          <Text style={styles.moreText}>
            {expanded ? 'Mostra meno' : `Mostra tutte (${competition.entities.length})`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Row({ item }: { item: HistoryPrediction }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const st = item.settlement.status;
  return (
    <View style={styles.row}>
      <View style={styles.rowTop}>
        <Text style={styles.rowMeta}>{marketLabel(item.market)}</Text>
        <Text style={styles.rowMeta}>{formatKickoffDay(item.kickoff_at)}</Text>
      </View>
      <Text style={styles.rowTitle}>{item.event_name ?? `Partita ${item.event_id.split(':')[1] ?? ''}`}</Text>
      <View style={styles.rowBottom}>
        <Text style={styles.rowPick} numberOfLines={1}>
          {selectionLabel(item.selection)}
          {item.odds != null ? ` · quota ${formatDecimal(item.odds, 2)}` : ''}
        </Text>
        <View style={[styles.badge, { backgroundColor: colors[STATUS_COLOR[st]] as string }]}>
          <Text style={styles.badgeText}>{STATUS_LABEL[st]}</Text>
        </View>
      </View>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    pad: { padding: spacing.lg },
    content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.sm },
    dimmed: { opacity: 0.4 },
    header: { gap: spacing.sm, paddingTop: spacing.sm },
    summary: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 56,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
      borderRadius: radii.md,
      paddingLeft: spacing.md,
      paddingRight: spacing.sm,
    },
    summaryDot: { width: 10, height: 10, borderRadius: 5 },
    summaryText: { flex: 1, minWidth: 0, gap: 1 },
    summaryTitle: { fontFamily: fonts.bodyBold, fontSize: fs(15), color: colors.ink },
    summaryLine: { fontFamily: fonts.body, fontSize: fs(12), color: colors.inkMuted },
    summaryBtn: { minHeight: 44, paddingHorizontal: 12, borderRadius: radii.sm, justifyContent: 'center' },
    summaryBtnText: { fontFamily: fonts.bodyBold, fontSize: fs(13) },
    hero: {
      backgroundColor: colors.surfaceElevated,
      borderColor: colors.line,
      borderWidth: 1,
      borderRadius: radii.md,
      padding: spacing.md,
      gap: 4,
    },
    kicker: {
      fontFamily: fonts.bodyMedium,
      fontSize: fs(11),
      color: colors.inkMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
    big: { fontFamily: fonts.display, fontSize: fs(56), color: colors.accentText, lineHeight: fs(60) },
    sub: { fontFamily: fonts.body, fontSize: fs(13), color: colors.inkMuted },
    stack: {
      flexDirection: 'row',
      height: 8,
      borderRadius: 4,
      overflow: 'hidden',
      marginVertical: spacing.sm,
      backgroundColor: colors.track,
    },
    legend: { flexDirection: 'row', gap: spacing.lg },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    legendText: { fontFamily: fonts.body, fontSize: fs(13), color: colors.ink },
    legendValue: { fontFamily: fonts.bodyBold, fontSize: fs(13), color: colors.ink },
    dot: { width: 8, height: 8, borderRadius: 4 },
    note: {
      fontFamily: fonts.body,
      fontSize: fs(12),
      color: colors.inkMuted,
      backgroundColor: colors.surfaceElevated,
      borderColor: colors.line,
      borderWidth: 1,
      borderRadius: radii.sm,
      padding: spacing.sm,
    },
    section: {
      fontFamily: fonts.bodyMedium,
      fontSize: fs(11),
      color: colors.inkMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.8,
      marginTop: spacing.xs,
    },
    group: {
      backgroundColor: colors.surfaceElevated,
      borderColor: colors.line,
      borderWidth: 1,
      borderRadius: radii.md,
      padding: spacing.md,
      gap: 2,
    },
    groupHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
    groupTitle: { flex: 1, fontFamily: fonts.bodyBold, fontSize: fs(14), color: colors.ink },
    groupRate: { fontFamily: fonts.bodyBold, fontSize: fs(16), color: colors.accentText },
    groupRateNa: { color: colors.inkMuted, fontFamily: fonts.body, fontSize: fs(13) },
    groupSub: { fontFamily: fonts.body, fontSize: fs(12), color: colors.inkMuted },
    entity: {
      borderTopWidth: 1,
      borderTopColor: colors.line,
      marginTop: spacing.sm,
      paddingTop: spacing.sm,
      gap: 2,
    },
    entityName: { flex: 1, fontFamily: fonts.bodyBold, fontSize: fs(14), color: colors.ink },
    entityRate: { fontFamily: fonts.bodyBold, fontSize: fs(14), color: colors.accentText },
    entityMarkets: { fontFamily: fonts.body, fontSize: fs(12), color: colors.ink },
    more: { minHeight: 44, justifyContent: 'center', alignItems: 'flex-start', marginTop: spacing.xs },
    moreText: { fontFamily: fonts.bodyBold, fontSize: fs(13), color: colors.accentText },
    row: {
      backgroundColor: colors.surfaceElevated,
      borderColor: colors.line,
      borderWidth: 1,
      borderRadius: radii.md,
      padding: spacing.md,
      gap: 3,
    },
    rowTop: { flexDirection: 'row', justifyContent: 'space-between' },
    rowMeta: { fontFamily: fonts.bodyMedium, fontSize: fs(11), color: colors.inkMuted },
    rowTitle: { fontFamily: fonts.bodyBold, fontSize: fs(15), color: colors.ink },
    rowBottom: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.sm,
    },
    rowPick: { flex: 1, fontFamily: fonts.body, fontSize: fs(13), color: colors.ink },
    badge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: radii.pill },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: fs(11), color: '#FFFFFF' },
    listEnd: {
      fontFamily: fonts.body,
      fontSize: fs(12),
      color: colors.inkMuted,
      textAlign: 'center',
      paddingVertical: spacing.md,
    },
    footer: {
      borderTopColor: colors.line,
      borderTopWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surface,
    },
    footText: { fontFamily: fonts.body, fontSize: fs(11), color: colors.inkMuted },
  });
