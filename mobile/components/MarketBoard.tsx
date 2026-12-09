import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { OutcomeDot } from '@/components/OutcomeDot';
import { useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { predictionTitle } from '@/constants/markets';
import { fonts, radii, spacing, type Palette, fs } from '@/constants/theme';
import type { UnifiedPrediction } from '@/types/api';
import { outcomeTone, scoreForMarket } from '@/utils/outcome';
import { selectionLabel } from '@/utils/selectionLabel';
import { displayOutcomes } from '@/utils/probability';

type Props = {
  item: UnifiedPrediction;
  /** Optional date for prediction detail deep-link. */
  date?: string;
};

/** Market card: all outcomes + "Scelta del modello" badge; tap opens EV/detail page. */
export function MarketBoard({ item, date }: Props) {
  const router = useRouter();
  const colors = useSportPalette();
  const styles = useThemedStyles(makeStyles);
  const tone = outcomeTone(item);
  const scoreLine = scoreForMarket(item.event, item.prediction.type);
  const recommendedKey = (item.prediction.selection.id || '').toLowerCase();
  const outcomes = displayOutcomes(item);
  const overlapping = item.prediction.type === 'multigol';

  const openDetail = () => {
    router.push({
      pathname: '/prediction/[id]',
      params: {
        id: item.id,
        sport: String(item.sport),
        ...(date ? { date } : {}),
      },
    });
  };

  return (
    <Pressable
      onPress={openDetail}
      style={({ pressed }) => [
        styles.card,
        tone === 'hit' && styles.cardHit,
        tone === 'miss' && styles.cardMiss,
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`${predictionTitle(item.prediction)}, apri dettaglio`}
    >
      <View style={styles.top}>
        <Text style={styles.marketName}>{predictionTitle(item.prediction)}</Text>
        <OutcomeDot tone={tone} size={12} />
      </View>

      {scoreLine ? <Text style={styles.score}>Risultato · {scoreLine}</Text> : null}

      <View style={styles.outcomes}>
        {outcomes.map((prob) => {
          const isRecommended =
            (prob.key || '').toLowerCase() === recommendedKey ||
            selectionLabel(prob.label).toLowerCase() ===
              selectionLabel(item.prediction.selection.name).toLowerCase();
          const pct = Math.round(Math.max(0, Math.min(1, prob.value)) * 100);
          return (
            <View
              key={`${prob.key}-${prob.label}`}
              style={[styles.outcomeRow, isRecommended && styles.outcomeRecommended]}
            >
              <View style={styles.outcomeLeft}>
                <Text
                  style={[styles.outcomeLabel, isRecommended && styles.outcomeLabelHot]}
                  numberOfLines={1}
                >
                  {selectionLabel(prob.label)}
                </Text>
                {isRecommended ? (
                  <View style={[styles.badge, { backgroundColor: colors.accent }]}>
                    <Text style={styles.badgeText}>Scelta del modello</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.outcomePct, isRecommended && styles.outcomeLabelHot]}>
                {pct}%
              </Text>
            </View>
          );
        })}
      </View>

      {overlapping ? (
        <Text style={styles.hint}>Le fasce si sovrappongono: le percentuali non sommano 100%.</Text>
      ) : null}
      <Text style={styles.hint}>Tocca per quote, EV e dettaglio</Text>
    </Pressable>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surfaceElevated,
      borderRadius: radii.md,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.line,
      gap: spacing.sm,
    },
    cardHit: { borderColor: colors.hit, backgroundColor: colors.hitBg },
    cardMiss: { borderColor: colors.miss, backgroundColor: colors.missBg },
    pressed: { opacity: 0.9 },
    top: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    marketName: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(15),
      color: colors.ink,
      flex: 1,
    },
    score: {
      fontFamily: fonts.body,
      fontSize: fs(13),
      color: colors.inkMuted,
    },
    outcomes: { gap: 6 },
    outcomeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: radii.sm,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    },
    outcomeRecommended: {
      borderColor: colors.accent,
      backgroundColor: colors.surfaceElevated,
    },
    outcomeLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
    },
    outcomeLabel: {
      fontFamily: fonts.bodyMedium,
      fontSize: fs(14),
      color: colors.ink,
    },
    outcomeLabelHot: { color: colors.accentDeep },
    outcomePct: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(15),
      color: colors.ink,
      minWidth: 44,
      textAlign: 'right',
    },
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    badgeText: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(10),
      color: colors.onAccent,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    hint: {
      fontFamily: fonts.body,
      fontSize: fs(11),
      color: colors.inkMuted,
      marginTop: 2,
    },
    hintMuted: {
      fontFamily: fonts.body,
      fontSize: fs(11),
      color: colors.warning,
      marginTop: 2,
    },
  });
