import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { LockIcon } from '@/components/LockIcon';
import { OutcomeDot } from '@/components/OutcomeDot';
import { ProbabilityRing } from '@/components/ProbabilityRing';
import { useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { predictionTitle } from '@/constants/markets';
import { familyLabel, marketFamily } from '@/utils/cardMarkets';
import { GUEST_FREE_MARKETS } from '@/utils/access';
import { fonts, radii, spacing, type Palette, fs } from '@/constants/theme';
import type { UnifiedPrediction } from '@/types/api';
import { decisionCode } from '@/utils/decisionFilter';
import { outcomeTone, type OutcomeTone } from '@/utils/outcome';
import { selectionLabel } from '@/utils/selectionLabel';

const ITEM_WIDTH = 84;
const FADE_WIDTH = 30;

const DECISION_SHORT = { PLAY: 'PLAY', BORDERLINE: 'BORDER', 'NO BET': 'NO BET' } as const;
const DECISION_LABEL = { PLAY: 'Play', BORDERLINE: 'Borderline', 'NO BET': 'No bet' } as const;

type Props = {
  /** Every prediction of the match, strongest first. */
  picks: UnifiedPrediction[];
  /** Tone of the card, so the right-edge fade matches its background. */
  cardTone: OutcomeTone;
  /** Guest view: the first markets are shown, the rest are placeholders and nothing scrolls. */
  locked?: boolean;
  onLockedPress?: () => void;
  /** Previsioni per famiglia: l'anello che rappresenta una famiglia mostra «+N» per le altre linee. */
  familySizes?: Map<string, number>;
  /** Tutte le previsioni della partita (per «Mercati · N»), anche quelle raccolte in un anello. */
  total?: number;
};

/**
 * All the markets of a match as circles on one horizontal row (strongest first):
 * "Mercati · N" + "scorri ›" above, a fade on the right edge while there is more, a thin
 * position bar below. With three markets or fewer there is nothing to scroll.
 */
export function MarketsStrip({ picks, cardTone, locked = false, onLockedPress, familySizes, total }: Props) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const [viewW, setViewW] = useState(0);
  const [contentW, setContentW] = useState(0);
  const [x, setX] = useState(0);

  const scrollable = contentW > viewW + 1 && viewW > 0;
  const maxX = Math.max(0, contentW - viewW);
  const atEnd = x >= maxX - 2;
  const thumb = scrollable ? Math.max(0.18, viewW / contentW) : 1;
  const thumbLeft = scrollable && maxX > 0 ? (x / maxX) * (1 - thumb) : 0;
  const bg =
    cardTone === 'hit' ? colors.hitBg : cardTone === 'miss' ? colors.missBg : colors.surfaceElevated;
  if (locked && picks.length > GUEST_FREE_MARKETS) {
    return <LockedStrip picks={picks} onPress={onLockedPress} bg={bg} />;
  }

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => setX(e.nativeEvent.contentOffset.x);
  const onLayout = (e: LayoutChangeEvent) => setViewW(e.nativeEvent.layout.width);

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.cap}>Mercati · {total ?? picks.length}</Text>
        {scrollable ? <Text style={styles.hint}>scorri ›</Text> : null}
      </View>

      <View style={styles.stripWrap} onLayout={onLayout}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          nestedScrollEnabled
          scrollEventThrottle={16}
          onScroll={onScroll}
          onContentSizeChange={(w) => setContentW(w)}
          contentContainerStyle={styles.row}
          keyboardShouldPersistTaps="handled"
          accessibilityLabel={`Tutti i mercati, ${picks.length}`}
        >
          {picks.map((pred) => (
            <RingItem key={pred.id} pred={pred} bg={bg} familySize={familySizes?.get(marketFamily(pred.prediction.type))} />
          ))}
        </ScrollView>
        {scrollable && !atEnd ? (
          <LinearGradient
            pointerEvents="none"
            colors={[`${bg}00`, bg]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.fade}
          />
        ) : null}
      </View>

      {scrollable ? (
        <View style={styles.indicator} pointerEvents="none">
          <View style={[styles.thumb, { width: `${thumb * 100}%`, left: `${thumbLeft * 100}%` }]} />
        </View>
      ) : null}
    </View>
  );
}

/** Guest: three real circles, then grey placeholders under a "+N mercati" pill. No real values are rendered. */
function LockedStrip({
  picks,
  onPress,
  bg,
}: {
  picks: UnifiedPrediction[];
  onPress?: () => void;
  bg: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const hidden = picks.length - GUEST_FREE_MARKETS;
  return (
    <Pressable
      onPress={onPress}
      style={styles.wrap}
      accessibilityRole="button"
      accessibilityLabel={`Mercati, ${picks.length}. Accedi per vederli tutti`}
    >
      <View style={styles.head}>
        <Text style={styles.cap}>Mercati · {picks.length}</Text>
        <View style={styles.lockChip}>
          <LockIcon size={11} color={colors.accentText} />
          <Text style={styles.lockChipText}>Accedi per scorrere</Text>
        </View>
      </View>
      <View style={styles.lockedRow}>
        {picks.slice(0, GUEST_FREE_MARKETS).map((pred) => (
          <RingItem key={pred.id} pred={pred} bg={bg} />
        ))}
        <View style={styles.lockedRest}>
          <View style={styles.lockedGhosts}>
            {[0, 1].map((i) => (
              <View key={i} style={styles.ghost}>
                <View style={styles.ghostRing} />
                <View style={styles.ghostBar} />
              </View>
            ))}
          </View>
          <View style={styles.lockPill}>
            <LockIcon size={12} color={colors.ink} />
            <Text style={styles.lockPillText}>+{hidden}</Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

function RingItem({ pred, bg, familySize = 1 }: { pred: UnifiedPrediction; bg: string; familySize?: number }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const tone = outcomeTone(pred);
  const arc = tone === 'hit' ? colors.hit : tone === 'miss' ? colors.missBadge : colors.accent;
  const decision = decisionCode(pred.decision?.code);
  const pickText = selectionLabel(pred.prediction.selection.name);
  const signed = splitSignedLine(pickText);
  return (
    <View style={styles.item}>
      <View style={styles.ringWrap}>
        <ProbabilityRing
          value={pred.prediction.confidence}
          color={arc}
          trackColor={colors.line}
          textColor={colors.ink}
        />
        {decision ? (
          <View
            style={[
              styles.decision,
              { backgroundColor: bg },
              decision === 'PLAY' && { backgroundColor: colors.accent, borderColor: colors.accent },
              decision === 'BORDERLINE' && { borderColor: colors.warning },
              decision === 'NO BET' && { borderColor: colors.inkMuted },
            ]}
            accessibilityLabel={DECISION_LABEL[decision]}
          >
            <Text
              style={[
                styles.decisionText,
                decision === 'PLAY' && { color: colors.onAccent },
                decision === 'BORDERLINE' && { color: colors.warning },
                decision === 'NO BET' && { color: colors.inkMuted },
              ]}
              maxFontSizeMultiplier={1.1}
            >
              {DECISION_SHORT[decision]}
            </Text>
          </View>
        ) : null}
        {familySize > 1 ? (
          /* «+N» sull'anello, non nell'etichetta: così il nome della famiglia non viene tagliato. */
          <View
            style={[styles.more, { backgroundColor: bg, borderColor: colors.line }]}
            accessibilityLabel={`altre ${familySize - 1} linee nel dettaglio`}
          >
            <Text style={styles.moreText} maxFontSizeMultiplier={1.1}>{`+${familySize - 1}`}</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.market} numberOfLines={1}>
        {/* Nome breve della famiglia anche con una sola linea: la linea è già nella scelta sotto. */}
        {familyLabel(marketFamily(pred.prediction.type)) ?? predictionTitle(pred.prediction)}
      </Text>
      <View style={styles.pickRow}>
        {signed ? (
          <>
            {/* Handicap: si accorcia il nome, mai la linea («G. Levinsky +4,5»). */}
            <Text style={styles.pick} numberOfLines={1}>
              {signed.name}
            </Text>
            <Text style={[styles.pick, styles.pickLine]} numberOfLines={1}>
              {signed.line}
            </Text>
          </>
        ) : (
          <Text style={styles.pick} numberOfLines={1}>
            {pickText}
          </Text>
        )}
        <OutcomeDot tone={tone} size={8} />
      </View>
      {pred.decision?.indicative ? (
        <Text
          style={styles.indicative}
          numberOfLines={1}
          accessibilityLabel="Indicativo: sul test il modello non batte il bookmaker"
        >
          Indicativo
        </Text>
      ) : null}
    </View>
  );
}

/** «Sinner -4,5» -> nome e linea separati; null se la scelta non finisce con una linea con segno. */
function splitSignedLine(label: string): { name: string; line: string } | null {
  const m = /^(.*\S)\s+([+\-−]\d+(?:,\d+)?)$/.exec(label);
  return m ? { name: m[1], line: m[2] } : null;
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    wrap: { gap: 8 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    cap: {
      fontFamily: fonts.bodyMedium,
      fontSize: fs(10),
      letterSpacing: 1,
      textTransform: 'uppercase',
      color: colors.inkMuted,
    },
    hint: { fontFamily: fonts.body, fontSize: fs(10), color: colors.inkMuted },
    // The row bleeds into the card padding so the next circle visibly peeks in from the edge.
    stripWrap: { marginRight: -spacing.md },
    row: { gap: 4, paddingRight: spacing.md, paddingTop: 5 },
    fade: { position: 'absolute', top: 0, bottom: 0, right: 0, width: FADE_WIDTH },
    item: { width: ITEM_WIDTH, alignItems: 'center', gap: 5 },
    ringWrap: { alignSelf: 'center' },
    // Badge on the ring's top-right corner; its fill hides the ring behind it.
    decision: {
      position: 'absolute',
      top: -4,
      right: -14,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: 'transparent',
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    decisionText: { fontFamily: fonts.bodyBold, fontSize: fs(8.5), letterSpacing: 0.4 },
    more: {
      position: 'absolute',
      right: -4,
      bottom: -2,
      minWidth: 24,
      paddingHorizontal: 4,
      paddingVertical: 1,
      borderRadius: 999,
      borderWidth: 1,
      alignItems: 'center',
    },
    moreText: { fontFamily: fonts.bodyBold, fontSize: fs(11), color: colors.ink },
    market: { fontFamily: fonts.body, fontSize: fs(10), color: colors.inkMuted, textAlign: 'center' },
    pickRow: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
    pick: {
      flexShrink: 1,
      fontFamily: fonts.bodyBold,
      fontSize: fs(12),
      color: colors.ink,
      textAlign: 'center',
    },
    pickLine: { flexShrink: 0 },
    indicative: { fontFamily: fonts.bodyBold, fontSize: fs(8.5), letterSpacing: 0.4, color: colors.warning },
    lockChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderRadius: radii.pill,
      paddingHorizontal: 8,
      paddingVertical: 2,
      backgroundColor: colors.accentSoft,
    },
    lockChipText: { fontFamily: fonts.bodyBold, fontSize: fs(10), color: colors.accentText },
    lockedRow: { flexDirection: 'row', gap: 4, overflow: 'hidden' },
    lockedRest: { flex: 1, minWidth: 0, justifyContent: 'center', alignItems: 'center' },
    lockedGhosts: { flexDirection: 'row', gap: 4, opacity: 0.45, alignSelf: 'flex-start' },
    ghost: { width: ITEM_WIDTH, alignItems: 'center', gap: 5 },
    ghostRing: { width: 52, height: 52, borderRadius: 26, borderWidth: 5, borderColor: colors.track },
    ghostBar: { width: 46, height: 8, borderRadius: 4, backgroundColor: colors.track, marginTop: 4 },
    lockPill: {
      position: 'absolute',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    lockPillText: { fontFamily: fonts.bodyBold, fontSize: fs(12), color: colors.ink },
    indicator: { height: 3, borderRadius: 3, backgroundColor: colors.track, overflow: 'hidden' },
    thumb: { position: 'absolute', top: 0, bottom: 0, borderRadius: 3, backgroundColor: colors.inkMuted },
  });
