import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { EventCardSkeleton } from '@/components/EventCardSkeleton';
import { EmptyState } from '@/components/EmptyState';
import { FilterChips } from '@/components/FilterChips';
import { FilterSheet } from '@/components/FilterSheet';
import { LadderBoard } from '@/components/LadderBoard';
import { MarketBoard } from '@/components/MarketBoard';
import { ScorersSection } from '@/components/ScorersSection';
import { SportThemeProvider, useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { fonts, fs, radii, spacing, type Palette } from '@/constants/theme';
import { BOOKINGS_API_READY } from '@/constants/features';
import { useEventBookings, useEventPredictions, useEventScorers } from '@/hooks/queries';
import type { EventBookingsResponse, EventScorersResponse, UnifiedPrediction } from '@/types/api';
import {
  DECISION_FILTERS,
  decisionHint,
  parseDecisionFilter,
  predictionMatchesDecision,
  type DecisionFilter,
} from '@/utils/decisionFilter';
import { compareMarkets, groupsFromTypes, marketGroup } from '@/utils/marketGroups';
import { formatEventTime } from '@/utils/dates';
import { blocksFor } from '@/utils/marketDisplay';
import { eventStatusLabel } from '@/utils/eventStatus';
import { formatApiError } from '@/utils/formatApiError';
import { scoreForMarket } from '@/utils/outcome';
import { isScorersUnsupported } from '@/utils/scorers';

const PLAYERS = 'scorers';
const BOOKINGS = 'bookings';
const NO_MARKETS = 'no-markets';

function sortMarkets(items: UnifiedPrediction[]): UnifiedPrediction[] {
  return [...items].sort((a, b) => compareMarkets(a.prediction, b.prediction));
}

export default function EventDetailScreen() {
  const { sport } = useLocalSearchParams<{ sport?: string }>();
  return (
    <SportThemeProvider sport={sport ? String(sport) : undefined}>
      <EventDetail />
    </SportThemeProvider>
  );
}

function EventDetail() {
  const { id, sport, date, decision: decisionParam } = useLocalSearchParams<{
    id: string;
    sport?: string;
    date?: string;
    decision?: string;
  }>();
  const [decision, setDecision] = useState<DecisionFilter>(() => parseDecisionFilter(decisionParam));
  const [section, setSection] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const colors = useSportPalette();
  const styles = useThemedStyles(makeStyles);
  const selectedDate = date ? String(date) : undefined;
  const query = useEventPredictions(String(id ?? ''), {
    sport: sport ? String(sport) : undefined,
    date: selectedDate,
  });

  const isFootball = (query.data?.items[0]?.sport ?? sport) === 'football';
  const scorers = useEventScorers(String(id ?? ''), isFootball);
  const bookings = useEventBookings(String(id ?? ''), isFootball && BOOKINGS_API_READY);

  const header = (
    <Stack.Screen
      options={{
        title: 'Evento',
        headerBackTitle: 'Indietro',
        headerStyle: { backgroundColor: colors.surfaceElevated },
        headerTintColor: colors.ink,
        headerTitleStyle: { color: colors.ink },
        contentStyle: { backgroundColor: colors.surface },
      }}
    />
  );

  if (query.isLoading) {
    return (
      <View style={styles.center}>
        {header}
        <EventCardSkeleton count={3} />
      </View>
    );
  }

  if (query.isError) {
    return (
      <View style={styles.errorWrap}>
        {header}
        <EmptyState
          title="Impossibile caricare i mercati"
          subtitle={formatApiError(query.error)}
          actionLabel="Riprova"
          onAction={() => query.refetch()}
          tone="error"
        />
      </View>
    );
  }

  const allItems = sortMarkets(query.data?.items ?? []);
  const items = allItems.filter((item) => predictionMatchesDecision(item, decision));
  const event = allItems[0]?.event;
  const title = event?.name ?? `Evento ${id}`;
  const timeLabel = formatEventTime(event?.start_time ?? null, event?.local_time);
  const scoreSample = event
    ? scoreForMarket(event, allItems[0]?.prediction.type || 'h2h')
    : null;
  const statusLabel = event
    ? eventStatusLabel(event, { selectedDate })
    : null;
  // Sezioni con il numero di mercati: quelle a zero (per la scelta del modello attiva) non compaiono.
  const sections: { label: string; value: string }[] = groupsFromTypes(
    items.map((item) => item.prediction.type),
  ).map((group) => ({
    label: `${group.label} · ${items.filter((item) => marketGroup(item.prediction.type).id === group.id).length}`,
    value: group.id,
  }));
  // Nessun mercato arrivato: la prima sezione resta «Mercati» e lo dice, invece di aprire
  // in silenzio Marcatori/Ammoniti come se i mercati non esistessero.
  const noMarkets = allItems.length === 0;
  if (noMarkets) sections.push({ label: 'Mercati · 0', value: NO_MARKETS });
  if (isFootball) {
    sections.push({ label: 'Marcatori', value: PLAYERS });
    if (BOOKINGS_API_READY) sections.push({ label: 'Ammoniti', value: BOOKINGS });
  }
  const active =
    section && sections.some((option) => option.value === section) ? section : sections[0]?.value;
  const showingPlayers = active === PLAYERS || active === BOOKINGS;
  const visibleMarkets =
    active && !showingPlayers
      ? items.filter((item) => marketGroup(item.prediction.type).id === active)
      : [];
  const activeLabel = sections.find((option) => option.value === active)?.label?.replace(/ · \d+$/, '');
  const decisionActive = decision !== 'all';
  const decisionLabel = DECISION_FILTERS.find((o) => o.value === decision)?.label;

  return (
    <View style={styles.screen}>
      {header}
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>
          {event?.competition?.name ?? 'Competizione'} · {timeLabel}
        </Text>
        {scoreSample ? (
          <Text style={styles.score}>Risultato · {scoreSample}</Text>
        ) : statusLabel ? (
          <Text style={styles.score}>Stato · {statusLabel}</Text>
        ) : null}
        {active && !showingPlayers && !noMarkets ? (
          <Text style={styles.subtitle}>
            {visibleMarkets.length} mercati · {activeLabel} · la scelta del modello è l’unica contata in statistica
          </Text>
        ) : null}
        {active ? (
          <View style={styles.filterRow}>
            {noMarkets ? null : (
              <Pressable
                onPress={() => setSheetOpen(true)}
                style={[styles.filterBtn, decisionActive && styles.filterBtnOn]}
                accessibilityRole="button"
                accessibilityLabel={
                  decisionActive ? `Filtro scelta del modello: ${decisionLabel}. Tocca per cambiare` : 'Filtra per scelta del modello'
                }
              >
                <Svg width={18} height={18} viewBox="0 0 18 18">
                  <Path
                    d="M2.5 3.5h13l-5 6.2V14l-3 1.5V9.7l-5-6.2z"
                    fill="none"
                    stroke={decisionActive ? colors.onAccent : colors.ink}
                    strokeWidth={1.6}
                    strokeLinejoin="round"
                  />
                </Svg>
                {decisionActive ? (
                  <Text style={styles.filterBtnText} maxFontSizeMultiplier={1.2}>
                    {decisionLabel}
                  </Text>
                ) : null}
              </Pressable>
            )}
            <View style={styles.chips}>
              <FilterChips
                options={sections}
                value={active}
                onChange={setSection}
                accessibilityLabel="Sezioni della partita"
              />
            </View>
          </View>
        ) : null}
      </View>
      <View style={styles.body}>
        {showingPlayers ? (
          <ScrollView style={styles.list} contentContainerStyle={styles.content}>
            <PlayersPane
              variant={active === BOOKINGS ? 'bookings' : 'scorers'}
              data={active === BOOKINGS ? bookings.data : scorers.data}
              isLoading={active === BOOKINGS ? bookings.isLoading : scorers.isLoading}
              isError={
                active === BOOKINGS
                  ? bookings.isError && !bookings.data
                  : scorers.isError && !scorers.data
              }
            />
          </ScrollView>
        ) : (
          <FlatList
            style={styles.list}
            contentContainerStyle={styles.content}
            data={blocksFor(visibleMarkets)}
            keyExtractor={(block) => (block.kind === 'ladder' ? `ladder-${block.type}` : block.item.id)}
            ListEmptyComponent={
              <EmptyState
                title={
                  noMarkets
                    ? 'Mercati non disponibili per questa partita'
                    : decision === 'all'
                      ? 'Nessun mercato per questo evento'
                      : 'Nessun mercato in questo stato'
                }
                subtitle={
                  noMarkets
                    ? 'Il server non ha mandato previsioni per questa partita. Riprova tra poco; marcatori e ammoniti restano qui accanto.'
                    : decision === 'all'
                    ? 'Prova a tornare indietro e riaprire la card, oppure cambia giorno.'
                    : 'Questo stato non ha previsioni su questa partita.'
                }
                actionLabel={decision === 'all' ? 'Riprova' : undefined}
                onAction={decision === 'all' ? () => query.refetch() : undefined}
              />
            }
            renderItem={({ item: block }) =>
              block.kind === 'ladder' ? (
                <LadderBoard type={block.type} items={block.items} date={selectedDate} />
              ) : (
                <MarketBoard item={block.item} date={selectedDate} />
              )
            }
          />
        )}
      </View>
      <FilterSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        sections={[
          {
            title: 'Scelta del modello',
            options: DECISION_FILTERS.map((o) => ({
              key: o.value,
              label: o.label,
              count: allItems.filter((item) => predictionMatchesDecision(item, o.value)).length,
              selected: decision === o.value,
              onPress: () => setDecision(o.value),
            })),
            note: decisionHint('all'),
          },
        ]}
        resultCount={items.length}
        unit={{ one: 'mercato', many: 'mercati' }}
        onReset={decisionActive ? () => setDecision('all') : undefined}
      />
    </View>
  );
}

function PlayersPane({
  variant,
  data,
  isLoading,
  isError,
}: {
  variant: 'scorers' | 'bookings';
  data: EventScorersResponse | EventBookingsResponse | undefined;
  isLoading: boolean;
  isError: boolean;
}) {
  const unavailable = !isLoading && (isError || !data || isScorersUnsupported(data));
  if (unavailable) {
    return (
      <EmptyState
        title={variant === 'bookings' ? 'Ammoniti non disponibili' : 'Marcatori non disponibili'}
        subtitle="Per questa partita il provider non ha la lista."
      />
    );
  }
  return (
    <ScorersSection
      variant={variant}
      data={data}
      isLoading={isLoading}
      isError={isError}
    />
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
    },
    errorWrap: {
      flex: 1,
      backgroundColor: colors.surface,
      justifyContent: 'center',
      padding: spacing.lg,
    },
    screen: { flex: 1, backgroundColor: colors.surface },
    body: { flex: 1, minHeight: 0 },
    list: { flex: 1, backgroundColor: colors.surface },
    content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.lg },
    header: {
      gap: 4,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.lg,
    },
    filterRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.sm },
    filterBtn: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 12,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    filterBtnOn: { backgroundColor: colors.accent, borderColor: colors.accent },
    filterBtnText: { fontFamily: fonts.bodyBold, fontSize: fs(13), color: colors.onAccent },
    chips: { flex: 1, minWidth: 0 },
    title: { fontFamily: fonts.bodyBold, fontSize: fs(22), color: colors.ink },
    subtitle: { fontFamily: fonts.body, fontSize: fs(14), color: colors.inkMuted },
    score: { fontFamily: fonts.bodyBold, fontSize: fs(16), color: colors.ink, marginTop: 4 },
  });
