import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { fonts, fs, radii, spacing, type Palette } from '@/constants/theme';
import {
  GROUP_PREFIX,
  groupButtonLabel,
  groupForSelection,
  marketGroupsForSport,
  type MarketGroup,
} from '@/utils/dayFilters';

type Props = {
  sport: string;
  /** Mercato (`h2h`), gruppo (`group:gol`) o nessuno (Tutti). */
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  /** Partite che restano con quella scelta. */
  countFor: (value: string | undefined) => number;
};

const countText = (n: number) => (n === 1 ? '1 partita' : `${n} partite`);

/**
 * Barra in basso con Tutti più i gruppi di mercati: entra sempre nello schermo, qualunque sia il
 * numero di mercati. Un gruppo con più mercati apre un elenco con il numero di partite per voce;
 * un gruppo con un solo mercato si sceglie subito.
 */
export function MarketGroupBar({ sport, value, onChange, countFor }: Props) {
  const colors = useSportPalette();
  const styles = useThemedStyles(makeStyles);
  const groups = marketGroupsForSport(sport);
  const activeGroup = groupForSelection(sport, value);
  const [open, setOpen] = useState<MarketGroup | null>(null);

  const pick = (next: string | undefined) => {
    onChange(next);
    setOpen(null);
  };

  const button = (
    key: string,
    label: string,
    selected: boolean,
    onPress: () => void,
    a11y: string,
    expandable: boolean,
    disabled = false,
  ) => (
    <Pressable
      key={key}
      onPress={onPress}
      disabled={disabled}
      style={[styles.btn, selected && styles.btnOn, disabled && styles.btnOff]}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled, ...(expandable ? { expanded: open?.id === key } : {}) }}
      accessibilityLabel={a11y}
    >
      <Text style={[styles.btnText, selected && styles.btnTextOn, disabled && styles.btnTextOff]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {label}
        {expandable ? (selected ? ' ▾' : ' ▴') : ''}
      </Text>
    </Pressable>
  );

  return (
    <View style={styles.bar} accessibilityRole="toolbar" accessibilityLabel="Mercato">
      {button('all', 'Tutti', !value, () => onChange(undefined), `Tutti i mercati, ${countText(countFor(undefined))}`, false)}
      {groups.map((g) => {
        const selected = activeGroup?.id === g.id;
        const label = groupButtonLabel(g, value);
        if (g.markets.length === 1) {
          const v = g.markets[0].value;
          const n = countFor(v);
          const off = n === 0 && !selected;
          const a11y = off ? `${g.label}, nessuna partita` : `${g.label}, ${countText(n)}`;
          return button(g.id, label, selected, () => onChange(selected ? undefined : v), a11y, false, off);
        }
        // Gruppo spento solo se nessun suo mercato ha partite: mai una lista vuota senza preavviso.
        const off = countFor(`${GROUP_PREFIX}${g.id}`) === 0 && !selected;
        const a11y = off ? `${g.label}, nessuna partita` : `${g.label}: scegli il mercato`;
        return button(g.id, label, selected, () => setOpen(g), a11y, true, off);
      })}

      <Modal visible={open !== null} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        <View style={styles.modalRoot}>
          <Pressable style={styles.backdrop} onPress={() => setOpen(null)} accessibilityRole="button" accessibilityLabel="Chiudi" />
          {open ? (
            <SafeAreaView edges={['bottom']} style={styles.popover} accessibilityViewIsModal>
              <Text style={styles.popTitle} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
                {open.label}
              </Text>
              {[{ label: `Tutti i mercati ${open.label.toLowerCase()}`, value: `${GROUP_PREFIX}${open.id}` }, ...open.markets].map((m) => {
                const n = countFor(m.value);
                const selected = value === m.value;
                const disabled = n === 0 && !selected;
                return (
                  <Pressable
                    key={m.value}
                    onPress={() => pick(m.value)}
                    disabled={disabled}
                    style={[styles.row, selected && styles.rowOn, disabled && styles.rowOff]}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled }}
                    accessibilityLabel={`${m.label}, ${disabled ? 'nessuna partita oggi' : countText(n)}`}
                  >
                    <Text style={[styles.rowText, selected && styles.rowTextOn, disabled && styles.rowTextOff]} maxFontSizeMultiplier={1.3}>
                      {m.label}
                    </Text>
                    <Text style={[styles.rowCount, selected && styles.rowTextOn, disabled && styles.rowTextOff]} maxFontSizeMultiplier={1.3}>
                      {n}
                    </Text>
                  </Pressable>
                );
              })}
              {sport === 'football' ? (
                <Text style={[styles.note, { color: colors.inkMuted }]} maxFontSizeMultiplier={1.3}>
                  Draw No Bet, Multigol e Risultato esatto sono nel dettaglio di ogni partita.
                </Text>
              ) : null}
            </SafeAreaView>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      paddingBottom: spacing.xs,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
      backgroundColor: colors.surface,
    },
    btn: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.line,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
    },
    btnOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
    btnOff: { borderColor: colors.track },
    btnText: { fontFamily: fonts.bodyMedium, fontSize: fs(14), color: colors.ink },
    btnTextOn: { fontFamily: fonts.bodyBold, color: colors.accentText },
    btnTextOff: { color: colors.inkMuted },
    modalRoot: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.5)' },
    popover: {
      marginHorizontal: spacing.md,
      marginBottom: 76,
      padding: spacing.md,
      gap: spacing.sm,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
    },
    popTitle: { fontFamily: fonts.bodyBold, fontSize: fs(16), color: colors.ink, marginBottom: 2 },
    row: {
      minHeight: 48,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.track,
      paddingHorizontal: spacing.md,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    rowOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
    rowOff: { backgroundColor: 'transparent', borderColor: colors.track },
    rowText: { fontFamily: fonts.bodyMedium, fontSize: fs(15), color: colors.ink },
    rowTextOn: { fontFamily: fonts.bodyBold, color: colors.accentText },
    rowTextOff: { color: colors.inkMuted },
    rowCount: { fontFamily: fonts.bodyBold, fontSize: fs(15), color: colors.ink },
    note: { fontFamily: fonts.body, fontSize: fs(12), lineHeight: fs(17) },
  });
