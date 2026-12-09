import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OptionChip } from '@/components/OptionChip';
import { useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { fonts, fs, radii, spacing, type Palette } from '@/constants/theme';

export type SheetOption = {
  key: string;
  label: string;
  count?: number;
  selected: boolean;
  onPress: () => void;
};

export type SheetSection = {
  title: string;
  options: SheetOption[];
  /** Spiegazione sotto le opzioni (es. perché un'opzione è spenta). */
  note?: string;
};

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Controlli già pronti (sport, giorno) sopra le sezioni. */
  top?: ReactNode;
  sections: SheetSection[];
  /** In fondo alle sezioni (es. statistica giornata). */
  bottom?: ReactNode;
  resultCount: number;
  /** Cosa si conta: partite (default) o mercati. */
  unit?: { one: string; many: string };
  /** Testo del pulsante finale al posto del conteggio (es. storico senza numeri). */
  applyLabel?: string;
  onReset?: () => void;
};

/**
 * Pannello dal basso con tutti i filtri della giornata. Ogni opzione mostra quante partite lascia;
 * il pulsante finale dice quante se ne vedranno.
 */
export function FilterSheet({ visible, onClose, top, sections, bottom, resultCount, unit, applyLabel, onReset }: Props) {
  const colors = useSportPalette();
  const styles = useThemedStyles(makeStyles);
  const u = unit ?? { one: 'partita', many: 'partite' };
  const showLabel =
    applyLabel ??
    (resultCount === 0 ? `Nessun risultato` : resultCount === 1 ? `Mostra 1 ${u.one}` : `Mostra ${resultCount} ${u.many}`);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Chiudi filtri" />
        <SafeAreaView edges={['bottom']} style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.handle} />
          <View style={styles.head}>
            <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
              Cosa vuoi vedere
            </Text>
            {onReset ? (
              <Pressable onPress={onReset} style={styles.reset} accessibilityRole="button" accessibilityLabel="Azzera i filtri">
                <Text style={[styles.resetText, { color: colors.accentText }]} maxFontSizeMultiplier={1.3}>
                  Azzera
                </Text>
              </Pressable>
            ) : null}
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            {top}
            {sections.map((section) => (
              <View key={section.title} style={styles.section}>
                <Text style={styles.sectionTitle} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
                  {section.title}
                </Text>
                <View style={styles.options}>
                  {section.options.map((o) => (
                    <OptionChip key={o.key} label={o.label} count={o.count} unit={unit} selected={o.selected} onPress={o.onPress} />
                  ))}
                </View>
                {section.note ? (
                  <Text style={styles.note} maxFontSizeMultiplier={1.3}>
                    {section.note}
                  </Text>
                ) : null}
              </View>
            ))}
            {bottom}
          </ScrollView>
          <Pressable
            onPress={onClose}
            style={[styles.apply, { backgroundColor: colors.accent }]}
            accessibilityRole="button"
            accessibilityLabel={`${showLabel}, chiudi i filtri`}
          >
            <Text style={[styles.applyText, { color: colors.onAccent }]} maxFontSizeMultiplier={1.3}>
              {showLabel}
            </Text>
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.6)' },
    sheet: {
      maxHeight: '88%',
      backgroundColor: colors.surfaceElevated,
      borderTopLeftRadius: radii.lg,
      borderTopRightRadius: radii.lg,
      borderTopWidth: 1,
      borderColor: colors.line,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.md,
    },
    handle: {
      alignSelf: 'center',
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.line,
      marginTop: spacing.sm,
    },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
    title: { fontFamily: fonts.bodyBold, fontSize: fs(18), color: colors.ink },
    reset: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
    resetText: { fontFamily: fonts.bodyBold, fontSize: fs(14) },
    scroll: { flexGrow: 0 },
    content: { gap: spacing.md, paddingBottom: spacing.md },
    section: { gap: spacing.sm },
    sectionTitle: {
      fontFamily: fonts.bodyBold,
      fontSize: fs(12),
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      color: colors.inkMuted,
    },
    options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    note: { fontFamily: fonts.body, fontSize: fs(12), lineHeight: fs(17), color: colors.inkMuted },
    apply: { minHeight: 52, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
    applyText: { fontFamily: fonts.bodyBold, fontSize: fs(16) },
  });
