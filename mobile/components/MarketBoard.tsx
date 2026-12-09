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
import { h2hDoubleChancePick } from '@/utils/modelPick';
import {
  deriveFromThreeWay,
  exactGrid,
  goalScaleMax,
  multigolBands,
  pctLabel,
  threeWay,
} from '@/utils/marketDisplay';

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
  const type = item.prediction.type;
  const outcomes = displayOutcomes(item);
  const overlapping = type === 'multigol';
  const derived = type === 'h2h' ? threeWayDerived(item) : null;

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

      {type === 'risultato_esatto' ? (
        <ExactScores item={item} recommendedKey={recommendedKey} />
      ) : type === 'multigol' ? (
        <MultigolScale item={item} recommendedKey={recommendedKey} />
      ) : (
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
      )}

      {derived ? (
        <DerivedEsito
          derived={derived}
          home={derived.homeName}
          away={derived.awayName}
          pick={h2hDoubleChancePick(item)}
        />
      ) : null}

      {overlapping ? (
        <Text style={styles.hint}>Le fasce si sovrappongono: le percentuali non sommano 100%.</Text>
      ) : null}
      <Text style={styles.hint}>Tocca per quote, EV e dettaglio</Text>
    </Pressable>
  );
}

type Derived = NonNullable<ReturnType<typeof deriveFromThreeWay>> & { homeName: string; awayName: string };

function threeWayDerived(item: UnifiedPrediction): Derived | null {
  const t = threeWay(item);
  if (!t) return null;
  const d = deriveFromThreeWay(t);
  if (!d) return null;
  return { ...d, homeName: selectionLabel(t.home.label), awayName: selectionLabel(t.away.label) };
}

/** Draw No Bet e doppia chance ricavati dalle stesse tre probabilità dell'1X2. */
function DerivedEsito({
  derived,
  home,
  away,
  pick,
}: {
  derived: Derived;
  home: string;
  away: string;
  /** Scelta del modello quando cade sulla doppia chance (1X2 «non casa» = X2). */
  pick: string | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const dcRows = [
    { label: '1X', value: derived.dc.homeDraw },
    { label: 'X2', value: derived.dc.drawAway },
    { label: '12', value: derived.dc.homeAway },
  ];
  return (
    <View style={styles.derived}>
      <Text style={styles.derivedTitle}>Ricavati dalle stesse probabilità</Text>
      <View style={styles.derivedRow} accessible accessibilityLabel={`Draw No Bet: ${home} ${pctLabel(derived.dnb.home)}, ${away} ${pctLabel(derived.dnb.away)}`}>
        <Text style={styles.derivedName}>Draw No Bet</Text>
        <View style={styles.derivedCells}>
          <Text style={styles.derivedCell} numberOfLines={1}>{`${home} ${pctLabel(derived.dnb.home)}`}</Text>
          <Text style={styles.derivedCell} numberOfLines={1}>{`${away} ${pctLabel(derived.dnb.away)}`}</Text>
        </View>
      </View>
      <View style={styles.derivedRow} accessible accessibilityLabel={`Doppia chance: ${dcRows.map((r) => `${r.label} ${pctLabel(r.value)}`).join(', ')}${pick ? `, scelta del modello ${pick}` : ''}`}>
        <Text style={styles.derivedName}>Doppia chance</Text>
        <View style={styles.derivedCells}>
          {dcRows.map((r) => (
            <Text key={r.label} style={[styles.derivedCell, r.label === pick && styles.derivedCellHot]}>
              {`${r.label} ${pctLabel(r.value)}`}
            </Text>
          ))}
        </View>
        {pick ? (
          <View style={[styles.badge, styles.derivedBadge, { backgroundColor: colors.accent }]}>
            <Text style={styles.badgeText}>{`Scelta del modello · ${pick}`}</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.hint}>Draw No Bet: se finisce pari il mercato è nullo, conta solo 1 contro 2.</Text>
    </View>
  );
}

/** Risultato esatto: il punteggio più probabile in grande, poi gli altri a tabellone e «Altro». */
function ExactScores({ item, recommendedKey }: { item: UnifiedPrediction; recommendedKey: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const { top, rest, other } = exactGrid(item);
  if (!top) return null;
  return (
    <View style={styles.outcomes}>
      <View style={[styles.exactTop, { borderColor: colors.accent }]} accessible accessibilityLabel={`Il più probabile: ${top.label}, ${pctLabel(top.value, 1)}`}>
        <Text style={[styles.exactTopScore, { color: colors.accentText }]}>{top.label}</Text>
        <View style={styles.exactTopText}>
          <Text style={[styles.exactTopTag, { color: colors.accentText }]}>
            {top.key.toLowerCase() === recommendedKey ? 'Il più probabile · scelta del modello' : 'Il più probabile'}
          </Text>
          <Text style={styles.exactTopPct}>{pctLabel(top.value, 1)}</Text>
        </View>
      </View>
      <View style={styles.exactGrid}>
        {rest.map((p) => {
          const strength = top.value > 0 ? p.value / top.value : 0;
          return (
            <View
              key={p.key}
              style={[styles.exactCell, { opacity: 0.55 + 0.45 * strength }]}
              accessible
              accessibilityLabel={`${p.label}, ${pctLabel(p.value, 1)}`}
            >
              <Text style={styles.exactScore}>{p.label}</Text>
              <Text style={styles.exactPct}>{pctLabel(p.value, 1)}</Text>
            </View>
          );
        })}
      </View>
      {other ? (
        <View style={styles.exactOther}>
          <Text style={styles.score}>Altro risultato</Text>
          <Text style={styles.exactPct}>{pctLabel(other.value, 1)}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Multigol: ogni fascia è una barra sulla scala dei gol, così si vede che si sovrappongono. */
function MultigolScale({ item, recommendedKey }: { item: UnifiedPrediction; recommendedKey: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const bands = multigolBands(item);
  if (bands.length === 0) return null;
  const max = goalScaleMax(bands);
  const ticks = Array.from({ length: max + 1 }, (_, i) => (i === max ? `${i}+` : String(i)));
  return (
    <View style={styles.outcomes}>
      <View style={styles.mgRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <View style={styles.mgLabelCol} />
        <View style={styles.mgTrack}>
          {ticks.map((t) => (
            <Text key={t} style={styles.mgTick}>{t}</Text>
          ))}
        </View>
      </View>
      {bands.map((b) => {
        const picked = b.key.toLowerCase() === recommendedKey;
        const from = Math.min(b.low, max);
        const to = Math.min(b.high, max);
        return (
          <View
            key={b.key}
            style={styles.mgRow}
            accessible
            accessibilityLabel={`Da ${b.low} a ${b.high} gol, ${pctLabel(b.value)}${picked ? ', scelta del modello' : ''}`}
          >
            <Text style={[styles.mgLabel, picked && { color: colors.accentText }]}>{b.key}</Text>
            <View style={styles.mgTrack}>
              {from > 0 ? <View style={{ flex: from }} /> : null}
              <View
                style={[
                  styles.mgBar,
                  { flex: to - from + 1 },
                  picked && { borderColor: colors.accent, backgroundColor: colors.accentSoft },
                ]}
              >
                <Text style={[styles.mgPct, picked && { color: colors.accentText }]}>{pctLabel(b.value)}</Text>
              </View>
              {max - to > 0 ? <View style={{ flex: max - to }} /> : null}
            </View>
          </View>
        );
      })}
    </View>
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
    derived: {
      gap: 8,
      paddingTop: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    derivedTitle: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(11),
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: colors.inkMuted,
    },
    derivedRow: { gap: 4 },
    derivedName: { fontFamily: fonts.bodyBold, fontSize: fs(13), color: colors.ink },
    derivedCells: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    derivedCell: {
      fontFamily: fonts.bodyMedium,
      fontSize: fs(13),
      color: colors.ink,
      backgroundColor: colors.track,
      borderRadius: radii.sm,
      paddingHorizontal: 10,
      paddingVertical: 6,
      overflow: 'hidden',
    },
    derivedCellHot: {
      color: colors.accentDeep,
      borderWidth: 1,
      borderColor: colors.accent,
      backgroundColor: colors.surfaceElevated,
    },
    derivedBadge: { alignSelf: 'flex-start', marginTop: 2 },
    exactTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      borderWidth: 1,
      borderRadius: radii.sm,
      backgroundColor: colors.accentSoft,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
    },
    exactTopScore: { fontFamily: fonts.display, fontSize: fs(44), lineHeight: fs(46) },
    exactTopText: { flex: 1, gap: 2 },
    exactTopTag: { fontFamily: fonts.bodyBold, fontSize: fs(11), textTransform: 'uppercase', letterSpacing: 0.5 },
    exactTopPct: { fontFamily: fonts.bodyBold, fontSize: fs(18), color: colors.ink },
    exactGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    exactCell: {
      width: '31.8%',
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      backgroundColor: colors.track,
      borderRadius: radii.sm,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    exactScore: { fontFamily: fonts.display, fontSize: fs(22), color: colors.ink },
    exactPct: { fontFamily: fonts.bodyBold, fontSize: fs(13), color: colors.ink },
    exactOther: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingTop: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    mgRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    mgLabelCol: { width: 40 },
    mgLabel: { width: 40, fontFamily: fonts.bodyBold, fontSize: fs(14), color: colors.ink },
    mgTrack: { flex: 1, flexDirection: 'row', justifyContent: 'space-between' },
    mgTick: { flex: 1, textAlign: 'center', fontFamily: fonts.body, fontSize: fs(11), color: colors.inkMuted },
    mgBar: {
      height: 32,
      borderRadius: radii.sm,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.track,
      alignItems: 'center',
      justifyContent: 'center',
    },
    mgPct: { fontFamily: fonts.bodyBold, fontSize: fs(13), color: colors.ink },
    hintMuted: {
      fontFamily: fonts.body,
      fontSize: fs(11),
      color: colors.warning,
      marginTop: 2,
    },
  });
