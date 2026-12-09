import { useRef, useState, type ComponentRef } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { fonts, fs, radii, spacing, type Palette } from '@/constants/theme';
import { DECISION_DISCLAIMER, DECISION_FILTERS, type DecisionFilter } from '@/utils/decisionFilter';

type Props = {
  value: DecisionFilter;
  onChange: (value: DecisionFilter) => void;
  /** Mercati per ogni scelta: a zero la voce è spenta. */
  countFor: (value: DecisionFilter) => number;
};

const MENU_WIDTH = 240;

/**
 * Pulsante «Tutte ▾ / Play ▾» accanto al nome della partita: dice sempre cosa mostra e apre un menu
 * corto sotto di sé, con il numero di mercati per voce.
 */
export function DecisionMenu({ value, onChange, countFor }: Props) {
  const colors = useSportPalette();
  const styles = useThemedStyles(makeStyles);
  const { width: screenW } = useWindowDimensions();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);
  const active = value !== 'all';
  const current = DECISION_FILTERS.find((o) => o.value === value)?.label ?? 'Tutte';
  const shown = value === 'all' ? 'Tutte' : current;

  const open = () => {
    ref.current?.measureInWindow((x: number, y: number, w: number, h: number) => {
      setAnchor({ top: y + h + 6, right: Math.max(spacing.md, screenW - (x + w)) });
    });
  };
  const close = () => setAnchor(null);

  return (
    <>
      <Pressable
        ref={ref}
        onPress={open}
        style={[styles.button, active && { backgroundColor: colors.accent, borderColor: colors.accent }]}
        accessibilityRole="button"
        accessibilityState={{ expanded: anchor !== null }}
        accessibilityLabel={`Scelta del modello: ${value === 'all' ? 'tutte' : current}. Tocca per cambiare`}
      >
        <Svg width={16} height={16} viewBox="0 0 18 18">
          <Path
            d="M2.5 3.5h13l-5 6.2V14l-3 1.5V9.7l-5-6.2z"
            fill="none"
            stroke={active ? colors.onAccent : colors.accentText}
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
        </Svg>
        <Text style={[styles.buttonText, { color: active ? colors.onAccent : colors.accentText }]} maxFontSizeMultiplier={1.2}>
          {`${shown} ▾`}
        </Text>
      </Pressable>
      <Modal visible={anchor !== null} transparent animationType="fade" onRequestClose={close}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityRole="button" accessibilityLabel="Chiudi menu" />
        {anchor ? (
          <View style={[styles.menu, { top: anchor.top, right: anchor.right }]} accessibilityViewIsModal>
            {DECISION_FILTERS.map((o) => {
              const n = countFor(o.value);
              const selected = value === o.value;
              const disabled = n === 0 && !selected;
              const label = o.value === 'all' ? 'Tutte le scelte' : o.label;
              return (
                <Pressable
                  key={o.value}
                  disabled={disabled}
                  onPress={() => {
                    onChange(o.value);
                    close();
                  }}
                  style={[styles.item, selected && styles.itemOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled }}
                  accessibilityLabel={`${label}, ${disabled ? 'nessun mercato' : n === 1 ? '1 mercato' : `${n} mercati`}`}
                >
                  <Text style={[styles.itemText, selected && styles.itemTextOn, disabled && styles.itemTextOff]} maxFontSizeMultiplier={1.3}>
                    {label}
                  </Text>
                  <Text style={[styles.itemCount, selected && styles.itemTextOn, disabled && styles.itemTextOff]} maxFontSizeMultiplier={1.3}>
                    {n}
                  </Text>
                </Pressable>
              );
            })}
            <Text style={styles.note} maxFontSizeMultiplier={1.3}>
              {DECISION_DISCLAIMER}
            </Text>
          </View>
        ) : null}
      </Modal>
    </>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    button: {
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.accent,
      backgroundColor: colors.accentSoft,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    buttonText: { fontFamily: fonts.bodyBold, fontSize: fs(13) },
    backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.35)' },
    menu: {
      position: 'absolute',
      width: MENU_WIDTH,
      padding: 6,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
    },
    item: {
      minHeight: 44,
      borderRadius: radii.sm,
      paddingHorizontal: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    itemOn: { backgroundColor: colors.accentSoft },
    itemText: { fontFamily: fonts.bodyMedium, fontSize: fs(14), color: colors.ink },
    itemTextOn: { fontFamily: fonts.bodyBold, color: colors.accentText },
    itemTextOff: { color: colors.inkMuted },
    itemCount: { fontFamily: fonts.bodyBold, fontSize: fs(14), color: colors.ink },
    note: { fontFamily: fonts.body, fontSize: fs(11), lineHeight: fs(15), color: colors.inkMuted, paddingHorizontal: 8, paddingVertical: 6 },
  });
