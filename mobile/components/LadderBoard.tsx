import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { OutcomeDot } from '@/components/OutcomeDot';
import { useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { fonts, fs, radii, spacing, type Palette } from '@/constants/theme';
import type { UnifiedPrediction } from '@/types/api';
import { isTwoSidedLadder, ladderRows, ladderTitle, pctLabel } from '@/utils/marketDisplay';
import { outcomeTone } from '@/utils/outcome';

type Props = {
  /** Chiave della scala (ladderKey): under_over, corners_line, games, handicap_games… */
  type: string;
  items: UnifiedPrediction[];
  date?: string;
};

/**
 * Un mercato con più linee (O/U gol, gol squadra, corner, cartellini, handicap, game) in una sola card: una riga
 * sottile per linea, barra della probabilità del lato sinistro e tacca al 50%. Solo probabilità:
 * questi mercati non hanno quote. Ogni riga apre il dettaglio di quella linea.
 */
export function LadderBoard({ type, items, date }: Props) {
  const router = useRouter();
  const colors = useSportPalette();
  const styles = useThemedStyles(makeStyles);
  const rows = ladderRows(items);
  if (rows.length === 0) return null;
  const left = rows[0].leftLabel;
  const right = rows[0].rightLabel;
  const parts = items[0]?.event.participants ?? [];
  const title = ladderTitle(type, { home: parts[0]?.name, away: parts[1]?.name });

  return (
    <View style={styles.card}>
      <View style={styles.top}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.meta}>{`${rows.length} linee`}</Text>
      </View>
      <View style={styles.legend} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text style={styles.legendText} numberOfLines={1}>{left}</Text>
        <Text style={styles.legendMid}>50%</Text>
        <Text style={[styles.legendText, styles.right]} numberOfLines={1}>{right}</Text>
      </View>
      {rows.map((r) => {
        const tone = outcomeTone(r.item);
        const leftPick = r.pick === 'left';
        const rightPick = r.pick === 'right';
        const leftPct = Math.max(0, Math.min(100, r.left * 100));
        return (
          <Pressable
            key={r.item.id}
            onPress={() =>
              router.push({
                pathname: '/prediction/[id]',
                params: { id: r.item.id, sport: String(r.item.sport), ...(date ? { date } : {}) },
              })
            }
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={`${title} ${r.line}: ${left} ${pctLabel(r.left)}, ${right} ${pctLabel(r.right)}${
              r.pick ? `, scelta del modello ${leftPick ? left : right}` : ''
            }. Apri dettaglio`}
          >
            <Text style={[styles.side, leftPick && { color: colors.accentText }]}>{pctLabel(r.left)}</Text>
            <View style={styles.track}>
              <View
                style={[
                  styles.fill,
                  { width: `${leftPct}%`, backgroundColor: colors.accentSoft, borderRightColor: colors.accent },
                ]}
              />
              <View style={[styles.mid, { backgroundColor: colors.inkMuted }]} />
              <Text style={styles.line}>{r.line}</Text>
            </View>
            <Text style={[styles.side, styles.right, rightPick && { color: colors.accentText }]}>{pctLabel(r.right)}</Text>
            {/* Posto fisso per il pallino: le barre restano allineate anche se solo alcune linee sono già decise. */}
            <View style={styles.dotSlot}>
              <OutcomeDot tone={tone} size={10} />
            </View>
          </Pressable>
        );
      })}
      <Text style={styles.hint}>
        {isTwoSidedLadder(type)
          ? `La barra è la probabilità di ${left} con la linea indicata; ${right} ha la linea opposta.`
          : 'La barra è la probabilità dell’Under; in colore il lato scelto dal modello.'}{' '}
        Tocca una linea per il dettaglio.
      </Text>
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
    top: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
    title: { fontFamily: fonts.bodyBold, fontSize: fs(15), color: colors.ink },
    meta: { fontFamily: fonts.body, fontSize: fs(12), color: colors.inkMuted },
    legend: { flexDirection: 'row', alignItems: 'center', paddingRight: 18 },
    legendText: { width: 72, fontFamily: fonts.bodyMedium, fontSize: fs(12), color: colors.inkMuted },
    legendMid: { flex: 1, textAlign: 'center', fontFamily: fonts.body, fontSize: fs(11), color: colors.inkMuted },
    right: { textAlign: 'right' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
    pressed: { opacity: 0.85 },
    dotSlot: { width: 10, alignItems: 'center' },
    side: { width: 44, fontFamily: fonts.bodyBold, fontSize: fs(14), color: colors.ink },
    track: {
      flex: 1,
      height: 34,
      borderRadius: radii.sm,
      backgroundColor: colors.track,
      overflow: 'hidden',
      justifyContent: 'center',
    },
    fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRightWidth: 2 },
    mid: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1 },
    line: {
      alignSelf: 'center',
      paddingHorizontal: 6,
      borderRadius: 4,
      overflow: 'hidden',
      backgroundColor: colors.track,
      fontFamily: fonts.bodyBold,
      fontSize: fs(14),
      color: colors.ink,
    },
    hint: { fontFamily: fonts.body, fontSize: fs(11), lineHeight: fs(16), color: colors.inkMuted },
  });
