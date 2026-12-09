import { Pressable, StyleSheet, Text } from 'react-native';

import { useThemedStyles } from '@/components/SportTheme';
import { fonts, fs, radii, type Palette } from '@/constants/theme';

type Props = {
  label: string;
  /** Partite che restano scegliendo questa opzione; omesso = nessun numero. */
  count?: number;
  /** Parola per lo screen reader accanto al numero (default partite). */
  unit?: { one: string; many: string };
  selected: boolean;
  onPress: () => void;
};

/**
 * Opzione dei filtri con il numero di partite che lascia. A zero è spenta (non porta mai a una
 * lista vuota) e lo dice allo screen reader. Alta 44 px: area di tocco piena.
 */
export function OptionChip({ label, count, unit, selected, onPress }: Props) {
  const styles = useThemedStyles(makeStyles);
  const disabled = count === 0 && !selected;
  const u = unit ?? { one: 'partita', many: 'partite' };
  const a11yCount = count === undefined ? '' : `, ${count === 1 ? `1 ${u.one}` : `${count} ${u.many}`}`;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.chip, selected && styles.chipOn, disabled && styles.chipOff]}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={`${label}${a11yCount}${disabled ? ', nessun risultato' : ''}`}
    >
      <Text style={[styles.label, selected && styles.labelOn, disabled && styles.labelOff]} maxFontSizeMultiplier={1.3}>
        {label}
        {count !== undefined ? <Text style={styles.count}>{`  ${count}`}</Text> : null}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    chip: {
      minHeight: 44,
      paddingHorizontal: 14,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
      justifyContent: 'center',
    },
    chipOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
    chipOff: { backgroundColor: 'transparent', borderColor: colors.track },
    label: { fontFamily: fonts.bodyMedium, fontSize: fs(15), color: colors.ink },
    labelOn: { fontFamily: fonts.bodyBold, color: colors.accentText },
    labelOff: { color: colors.inkMuted },
    count: { fontFamily: fonts.bodyBold },
  });
