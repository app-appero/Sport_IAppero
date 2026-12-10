import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { SPORTS, type SportId } from '@/components/SportRail';
import { useSportPalette, useThemedStyles } from '@/components/SportTheme';
import { fonts, fs, radii, sportPalettes, spacing, type Palette } from '@/constants/theme';
import { buildDayWindow } from '@/utils/dates';
import { dayLabel } from '@/utils/dayFilters';
import type { ListPhase } from '@/utils/dayOrder';

type PhaseChip = { value: ListPhase; label: string; count: number };

type Props = {
  sport: SportId;
  showSport: boolean;
  onSportChange: (sport: SportId) => void;
  date: string;
  today: string;
  onDateChange: (date: string) => void;
  /** Apre il pannello (campionato, scelta del modello, giorno da calendario). */
  onOpenFilters: () => void;
  activeCount: number;
  competitionLabel?: string;
  onClearCompetition: () => void;
  decisionLabel?: string;
  onClearDecision: () => void;
  phase: ListPhase;
  phases: PhaseChip[];
  onPhaseChange: (phase: ListPhase) => void;
};

const SHORT_WEEKDAY = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];

/**
 * Testata V1 «tre righe sottili»: sport e giorno sulla stessa riga, poi una sola fila scorrevole con
 * il pulsante Filtri, i filtri attivi (si tolgono con ✕) e le fasi con il numero di partite.
 */
export function FilterHeaderV1(props: Props) {
  const colors = useSportPalette();
  const styles = useThemedStyles(makeStyles);
  const days = buildDayWindow();
  const idx = days.findIndex((d) => d.value === props.date);
  const prev = idx > 0 ? days[idx - 1].value : null;
  const next = idx >= 0 && idx < days.length - 1 ? days[idx + 1].value : null;
  const label = dayLabel(props.date, props.today);
  const weekday = SHORT_WEEKDAY[new Date(`${props.date}T12:00:00Z`).getUTCDay()];
  const dayText = label === 'Oggi' || label === 'Ieri' || label === 'Domani' ? `${label} · ${weekday} ${Number(props.date.slice(8))}` : label;

  const phases = props.phases.filter((p) => p.count > 0 || p.value === props.phase);

  return (
    <View style={styles.wrap}>
      <View style={styles.line}>
        {props.showSport ? (
          <View style={styles.segment} accessibilityRole="tablist" accessibilityLabel="Sport">
            {SPORTS.map((s) => {
              const on = s.value === props.sport;
              const pal = sportPalettes[s.value];
              return (
                <Pressable
                  key={s.value}
                  onPress={() => props.onSportChange(s.value)}
                  style={[styles.segBtn, on && { backgroundColor: pal.accent }]}
                  hitSlop={{ top: 4, bottom: 4 }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={s.label}
                >
                  {on ? null : <View style={[styles.dot, { backgroundColor: pal.accent }]} />}
                  <Text style={[styles.segText, on && { color: pal.onAccent, fontFamily: fonts.bodyBold }]} maxFontSizeMultiplier={1.2}>
                    {s.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        <View style={styles.day}>
          <Pressable
            onPress={() => prev && props.onDateChange(prev)}
            disabled={!prev}
            style={styles.arrow}
            hitSlop={{ top: 1, bottom: 1, left: 7, right: 7 }}
            accessibilityRole="button"
            accessibilityLabel="Giorno precedente"
          >
            <Text style={[styles.arrowText, !prev && { opacity: 0.3 }]}>‹</Text>
          </Pressable>
          <Pressable
            onPress={props.onOpenFilters}
            style={styles.dayMid}
            accessibilityRole="button"
            accessibilityLabel={`Giorno: ${dayText}. Tocca per scegliere un altro giorno`}
          >
            <Text style={styles.dayText} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {dayText}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => next && props.onDateChange(next)}
            disabled={!next}
            style={styles.arrow}
            hitSlop={{ top: 1, bottom: 1, left: 7, right: 7 }}
            accessibilityRole="button"
            accessibilityLabel="Giorno successivo"
          >
            <Text style={[styles.arrowText, !next && { opacity: 0.3 }]}>›</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <View style={styles.chipRow} collapsable={false}>
          <Pressable
            onPress={props.onOpenFilters}
            style={styles.chip}
            accessibilityRole="button"
            accessibilityLabel={props.activeCount > 0 ? `Filtri, ${props.activeCount} attivi` : 'Filtri'}
          >
            <Svg width={16} height={16} viewBox="0 0 24 24">
              <Path d="M4 6h16M7 12h10M10 18h4" stroke={colors.ink} strokeWidth={2.2} strokeLinecap="round" fill="none" />
            </Svg>
            {props.activeCount > 0 ? (
              <View style={[styles.badge, { backgroundColor: colors.accent }]}>
                <Text style={[styles.badgeText, { color: colors.onAccent }]}>{props.activeCount}</Text>
              </View>
            ) : null}
          </Pressable>
          {props.competitionLabel ? (
            <ActiveChip label={props.competitionLabel} onClear={props.onClearCompetition} />
          ) : null}
          {props.decisionLabel ? <ActiveChip label={props.decisionLabel} onClear={props.onClearDecision} /> : null}
          {phases.map((p) => {
            const on = p.value === props.phase;
            return (
              <Pressable
                key={p.value}
                onPress={() => props.onPhaseChange(p.value)}
                style={[styles.chip, on && styles.chipOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${p.label}, ${p.count === 1 ? '1 partita' : `${p.count} partite`}`}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]} maxFontSizeMultiplier={1.2}>
                  {`${p.label} ${p.count}`}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

function ActiveChip({ label, onClear }: { label: string; onClear: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={onClear}
      style={[styles.chip, styles.chipOn]}
      accessibilityRole="button"
      accessibilityLabel={`Togli il filtro ${label}`}
    >
      <Text style={[styles.chipText, styles.chipTextOn]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {`${label} ✕`}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    wrap: { gap: 10, marginTop: 4 },
    line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    segment: {
      flexDirection: 'row',
      height: 44,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
      paddingHorizontal: 3,
      alignItems: 'center',
    },
    segBtn: {
      // Alta 42 (tutto il segmento meno il bordo): area di tocco piena anche sul web.
      height: 42,
      paddingHorizontal: 10,
      borderRadius: radii.pill,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    dot: { width: 7, height: 7, borderRadius: 4 },
    segText: { fontFamily: fonts.bodyMedium, fontSize: fs(14), color: colors.ink },
    day: {
      flex: 1,
      minWidth: 0,
      height: 44,
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
    },
    // Freccia stretta (l'area di tocco arriva a 44 con hitSlop) per lasciare spazio a «Oggi · dom 20» sui 360 px.
    arrow: { width: 30, height: 42, alignItems: 'center', justifyContent: 'center' },
    arrowText: { fontFamily: fonts.bodyBold, fontSize: fs(20), color: colors.inkMuted },
    dayMid: { flex: 1, minWidth: 0, height: 42, alignItems: 'center', justifyContent: 'center' },
    dayText: { fontFamily: fonts.bodyBold, fontSize: fs(14), color: colors.ink },
    chips: { paddingRight: spacing.md },
    chipRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
    chip: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 12,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceElevated,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    chipOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
    chipText: { fontFamily: fonts.bodyMedium, fontSize: fs(13), color: colors.ink },
    chipTextOn: { fontFamily: fonts.bodyBold, color: colors.accentText },
    badge: { minWidth: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
    badgeText: { fontFamily: fonts.bodyBold, fontSize: fs(11) },
  });
