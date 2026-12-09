import { StyleSheet, Text, View } from 'react-native';

import { useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { fonts, fs, spacing, type Palette } from '@/constants/theme';
import type { FeedItem } from '@/types/api';
import { cardExact, cardMultigol, pctLabel } from '@/utils/marketDisplay';
import { outcomeTone, type OutcomeTone } from '@/utils/outcome';
import { isEventDone } from '@/utils/dayOrder';
import { todayKey } from '@/utils/dates';

/**
 * Riga della card con «Risultato esatto | Multigol», stessa forma di Marcatori/Gialli: si leggono
 * senza scorrere la fila degli anelli. A partita finita, pallino verde o rosso e punteggio uscito.
 */
export function CardBoards({ item }: { item: FeedItem }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useSportPalette();
  const exactItem = item.predictions.find((p) => p.prediction.type === 'risultato_esatto');
  const mgItem = item.predictions.find((p) => p.prediction.type === 'multigol');
  if (!exactItem && !mgItem) return null;

  const s = item.event.score;
  const finalScore =
    isEventDone(item.event, todayKey()) && s?.home != null && s?.away != null ? { home: s.home, away: s.away } : null;
  const exact = exactItem ? cardExact(exactItem, finalScore) : null;
  const mg = mgItem ? cardMultigol(mgItem) : null;

  const dot = (tone: OutcomeTone) =>
    tone ? <View style={[styles.dot, { backgroundColor: tone === 'hit' ? colors.hit : colors.miss }]} /> : null;

  const exactTone = exact ? outcomeTone(exact.item) : null;
  const exactMissed = exactTone === 'miss' || Boolean(exact?.actual);
  const mgTone = mg ? outcomeTone(mg.item) : null;

  return (
    <View style={styles.row}>
      {exact ? (
        <View
          style={styles.cell}
          accessible
          accessibilityLabel={
            `Risultato esatto più probabile ${exact.pick}, ${pctLabel(exact.value, 1)}` +
            (exact.actual
              ? `. Uscito ${exact.actual.score}${exact.actual.value != null ? `, era al ${pctLabel(exact.actual.value, 1)}` : ''}`
              : exactTone === 'hit'
                ? '. Preso'
                : '')
          }
        >
          <Text style={styles.label}>RISULTATO ESATTO</Text>
          <View style={styles.valueLine}>
            <Text style={[styles.big, { color: exactMissed ? colors.inkMuted : colors.accentText }, exactMissed && styles.struck]}>
              {exact.pick}
            </Text>
            {exactMissed ? null : <Text style={styles.pct}>{pctLabel(exact.value, 1)}</Text>}
            {dot(exactTone ?? (exact.actual ? 'miss' : null))}
          </View>
          <Text style={styles.sub} numberOfLines={1}>
            {exact.actual
              ? `uscito ${exact.actual.score}${exact.actual.value != null ? ` · era al ${pctLabel(exact.actual.value, 1)}` : ''}`
              : exact.next.length
                ? `poi ${exact.next.join(' · ')}`
                : ' '}
          </Text>
        </View>
      ) : null}
      {mg ? (
        <View
          style={[styles.cell, exact ? styles.cellRight : null]}
          accessible
          accessibilityLabel={`Multigol da ${mg.band.low} a ${mg.band.high} gol, ${pctLabel(mg.band.value)}${
            mgTone === 'hit' ? '. Preso' : mgTone === 'miss' ? '. Non preso' : ''
          }`}
        >
          <Text style={styles.label}>MULTIGOL</Text>
          <View style={styles.valueLine}>
            <Text style={[styles.big, { color: colors.accentText }]}>{mg.band.key}</Text>
            <Text style={styles.pct}>{pctLabel(mg.band.value)}</Text>
            {dot(mgTone)}
          </View>
          <View style={styles.scale}>
            {Array.from({ length: mg.max + 1 }, (_, g) => (
              <View
                key={g}
                style={[styles.tick, { backgroundColor: g >= mg.band.low && g <= mg.band.high ? colors.accent : colors.track }]}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
      paddingTop: spacing.sm,
      marginTop: spacing.xs,
    },
    cell: { flex: 1, minWidth: 0, gap: 3, paddingRight: 10 },
    cellRight: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line, paddingLeft: 12, paddingRight: 0 },
    label: { fontFamily: fonts.bodyBold, fontSize: fs(11), letterSpacing: 0.8, color: colors.inkMuted },
    valueLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    big: { fontFamily: fonts.display, fontSize: fs(28), lineHeight: fs(30) },
    struck: { textDecorationLine: 'line-through' },
    pct: { fontFamily: fonts.bodyBold, fontSize: fs(13), color: colors.ink },
    dot: { width: 8, height: 8, borderRadius: 4 },
    sub: { fontFamily: fonts.body, fontSize: fs(11), color: colors.inkMuted },
    scale: { flexDirection: 'row', gap: 2, marginTop: 3 },
    tick: { flex: 1, height: 5, borderRadius: 2 },
  });
