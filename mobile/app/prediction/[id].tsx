import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { LowReliabilityBadge } from '@/components/LowReliabilityBadge';
import { BrandHeader } from '@/components/BrandHeader';
import { EventCardSkeleton } from '@/components/EventCardSkeleton';
import { EmptyState } from '@/components/EmptyState';
import { SportThemeProvider, useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { predictionTitle } from '@/constants/markets';
import { fonts, radii, spacing, type Palette, fs } from '@/constants/theme';
import { usePredictionDetail } from '@/hooks/queries';
import { DECISION_DISCLAIMER } from '@/utils/decisionFilter';
import { formatApiError } from '@/utils/formatApiError';
import { outcomeTone, scoreForMarket } from '@/utils/outcome';
import { selectionLabel } from '@/utils/selectionLabel';
import { h2hDoubleChancePick } from '@/utils/modelPick';
import { formatDecimal } from '@/utils/numbers';
import { formatProbability, outcomesFor } from '@/utils/probability';

const fmtPct = formatProbability;

function fmtEv(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  const pct = value * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${formatDecimal(pct, 1)}%`;
}

function fmtOdd(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  return formatDecimal(value, 2);
}

function decisionLabel(code: string | null | undefined): string {
  if (!code) return '—';
  const key = code.trim().toUpperCase().replace(/[_-]+/g, ' ');
  if (key === 'NO BET' || key === 'NOBET') return 'No bet';
  if (key === 'PLAY') return 'Play';
  if (key === 'BORDERLINE') return 'Borderline';
  return code;
}

/** Provider jargon → short Italian note (never looks like a crash). */
function decisionReasonNote(reason: string | null | undefined): string | null {
  if (!reason?.trim()) return null;
  const raw = reason.trim();
  if (/quota inferiore.*void/i.test(raw) || /below.*void/i.test(raw)) {
    return 'La quota di mercato è sotto la soglia void del modello: il provider segna No bet.';
  }
  if (/no\s*edge/i.test(raw)) {
    return 'Nessun edge positivo rispetto alla quota: il provider segna No bet.';
  }
  return raw;
}

export default function PredictionDetailScreen() {
  const { sport } = useLocalSearchParams<{ sport?: string }>();
  return (
    <SportThemeProvider sport={sport ? String(sport) : undefined}>
      <PredictionDetail />
    </SportThemeProvider>
  );
}

function PredictionDetail() {
  const { id, date } = useLocalSearchParams<{ id: string; date?: string }>();
  const colors = useSportPalette();
  const styles = useThemedStyles(makeStyles);
  const selectedDate = date ? String(date) : undefined;
  const query = usePredictionDetail(String(id ?? ''), { date: selectedDate });

  const header = (
    <Stack.Screen
      options={{
        title: 'Predizione',
        headerBackTitle: 'Indietro',
        headerStyle: { backgroundColor: colors.surfaceElevated },
        headerTintColor: colors.ink,
        headerTitleStyle: { color: colors.ink },
        contentStyle: { backgroundColor: colors.surface },
      }}
    />
  );

  if (query.isLoading && !query.data) {
    return (
      <View style={styles.center}>
        {header}
        <EventCardSkeleton count={3} />
      </View>
    );
  }

  if ((query.isError && !query.data) || !query.data) {
    return (
      <View style={styles.errorWrap}>
        {header}
        <EmptyState
          title="Impossibile caricare la predizione"
          subtitle={formatApiError(query.error)}
          actionLabel="Riprova"
          onAction={() => query.refetch()}
          tone="error"
        />
      </View>
    );
  }

  const item = query.data;
  const tone = outcomeTone(item);
  const scoreLine = scoreForMarket(item.event, item.prediction.type);
  const recommendedKey = (item.prediction.selection.id || '').toLowerCase();
  const outcomes = outcomesFor(item);
  const dcPick = h2hDoubleChancePick(item);
  const pricing = item.pricing;
  const decision = item.decision;
  const hasExtras =
    pricing?.expected_value != null ||
    pricing?.odds_decimal != null ||
    pricing?.probability_edge != null ||
    decision?.code != null;
  const reasonNote = decisionReasonNote(decision?.reason);

  return (
    <>
      {header}
      <ScrollView style={styles.list} contentContainerStyle={styles.content}>
        <BrandHeader size="sm" />
        <Text style={styles.kicker}>{predictionTitle(item.prediction)}</Text>
        <Text style={styles.title}>{item.event.name}</Text>
        <Text style={styles.subtitle}>
          {item.event.competition?.name ?? 'Competizione'}
        </Text>
        {scoreLine ? (
          <Text style={styles.score}>Risultato · {scoreLine}</Text>
        ) : null}
        {tone ? (
          <Text style={styles.tone}>
            Scelta del modello · {tone === 'hit' ? 'presa' : 'non presa'}
          </Text>
        ) : null}

        <Text style={styles.section}>Esiti</Text>
        <View style={styles.board}>
          {outcomes.map((prob) => {
            const isRecommended =
              (prob.key || '').toLowerCase() === recommendedKey ||
              selectionLabel(prob.label).toLowerCase() ===
                selectionLabel(item.prediction.selection.name).toLowerCase();
            return (
              <View
                key={`${prob.key}-${prob.label}`}
                style={[styles.row, isRecommended && styles.rowHot]}
              >
                <View style={styles.rowLeft}>
                  <Text style={styles.rowLabel}>{selectionLabel(prob.label)}</Text>
                  {isRecommended ? (
                    <View style={[styles.badge, { backgroundColor: colors.accent }]}>
                      <Text style={styles.badgeText}>Scelta del modello</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.rowPct}>{fmtPct(prob.value)}</Text>
              </View>
            );
          })}
        </View>
        {dcPick ? (
          <Text style={styles.tone}>
            Scelta del modello · {dcPick} della doppia chance
            {item.prediction.confidence != null ? ` · ${fmtPct(item.prediction.confidence)}` : ''}
          </Text>
        ) : null}

        <Text style={styles.section}>Stima del modello e quote</Text>
        {decision?.indicative ? (
          <LowReliabilityBadge
            label="Indicativo"
            accessibilityText="Indicativo: sul test il modello non batte il bookmaker"
          />
        ) : decision?.low_reliability ? (
          <LowReliabilityBadge />
        ) : null}
        {hasExtras ? (
          <View style={styles.board}>
            <InfoRow
              styles={styles}
              label="Decisione"
              value={decisionLabel(decision?.code)}
            />
            <InfoRow
              styles={styles}
              label="EV stimato"
              value={fmtEv(pricing?.expected_value ?? null)}
            />
            <InfoRow
              styles={styles}
              label="Edge probabilità"
              value={fmtPct(pricing?.probability_edge ?? null)}
            />
            <InfoRow
              styles={styles}
              label="Quota"
              value={fmtOdd(pricing?.odds_decimal ?? null)}
            />
            <InfoRow
              styles={styles}
              label="Quota fair"
              value={fmtOdd(pricing?.fair_odds ?? null)}
            />
            {reasonNote ? (
              <View style={styles.reasonBox}>
                <Text style={styles.reasonLabel}>Nota</Text>
                <Text style={styles.reason}>{reasonNote}</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <Text style={styles.muted}>
            Per questo mercato il provider non ha inviato EV o quote. Restano le
            probabilità degli esiti sopra.
          </Text>
        )}
        {hasExtras ? <Text style={styles.disclaimer}>{DECISION_DISCLAIMER}</Text> : null}
      </ScrollView>
    </>
  );
}

function InfoRow({
  styles,
  label,
  value,
}: {
  styles: ReturnType<typeof makeStyles>;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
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
    list: { flex: 1, backgroundColor: colors.surface },
    content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: 40 },
    kicker: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(12),
      color: colors.inkMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginTop: spacing.sm,
    },
    title: { fontFamily: fonts.bodyBold, fontSize: fs(22), color: colors.ink },
    subtitle: { fontFamily: fonts.body, fontSize: fs(14), color: colors.inkMuted },
    score: { fontFamily: fonts.bodyBold, fontSize: fs(15), color: colors.ink },
    tone: { fontFamily: fonts.bodyMedium, fontSize: fs(13), color: colors.accentText },
    section: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(13),
      color: colors.inkMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginTop: spacing.md,
    },
    board: {
      backgroundColor: colors.surfaceElevated,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.line,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
      gap: spacing.sm,
    },
    rowHot: { backgroundColor: colors.accentSoft },
    rowLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    rowLabel: { fontFamily: fonts.bodyMedium, fontSize: fs(15), color: colors.ink },
    rowPct: { fontFamily: fonts.bodyBold, fontSize: fs(16), color: colors.ink },
    badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
    badgeText: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(10),
      color: colors.onAccent,
      textTransform: 'uppercase',
    },
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    infoLabel: { fontFamily: fonts.body, fontSize: fs(14), color: colors.inkMuted },
    infoValue: { fontFamily: fonts.bodyBold, fontSize: fs(15), color: colors.ink },
    reasonBox: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      gap: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
      backgroundColor: colors.surface,
    },
    reasonLabel: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(11),
      color: colors.inkMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    reason: {
      fontFamily: fonts.body,
      fontSize: fs(13),
      color: colors.inkMuted,
      lineHeight: fs(18),
    },
    muted: { fontFamily: fonts.body, fontSize: fs(14), color: colors.inkMuted },
    disclaimer: { fontFamily: fonts.body, fontSize: fs(12), lineHeight: fs(16), color: colors.inkMuted },
  });
