import { formatDuration, sum, toKm, weightedPace } from '@/utils/basic_function';
import { formatPace } from '@/utils/fitParser';
import { FontAwesome5, Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, View, } from 'react-native';
import { dateKey, groupSessionsByDate, weekDistance, weekDuration } from '../../utils/sessionStats';
import { loadAllWorkouts, loadCalendarWorkoutInfo, loadDayNotes, loadWorkoutTypes, saveCalendarWorkoutInfo, saveDayNote } from '../../utils/storage';
import { Session, WorkoutType } from '../../utils/types';

const COLORS = { bg: '#0D0D0D', card: '#1A1A1A', accent: '#C8F135', text: '#FFFFFF', muted: '#8A8A8A' };

function getMonthGrid(year: number, month: number): Date[][] {
  const first = new Date(year, month, 1);
  const startOffset = (first.getDay() + 6) % 7; // Montag = 0
  const gridStart = new Date(year, month, 1-14 - startOffset);
  const weeks: Date[][] = [];
  let cursor = new Date(gridStart);
  while (cursor.getMonth() === month || weeks.length < 6) {
    const week: Date[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
    if (cursor.getMonth() !== month && cursor > first) {
    const week2: Date[] = [];
    for (let i = 0; i < 7; i++) {
      week2.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week2);
      break;
  }}
  return weeks;
}

 function buildSessionInfo(session: Session): string {
  const sport = String(session.woType?.sports ?? '').toLowerCase();
  const totalDistance = sum(session.laps.map(l => l.distance));

  if (sport.includes('bike')) {
    const duration = formatDuration(sum(session.laps.map(l => l.duration)));
    return session.avgPower > 0
      ? `${duration} @ ${Math.round(session.avgPower)}W`
      : duration;
  }

  if (sport === 'running') {
    const fastLaps = session.laps.filter(l => l.isFast);
    const relevantLaps = fastLaps.length > 0 ? fastLaps : session.laps;
    const pace = weightedPace(relevantLaps);
    const paceText = pace != null ? ` @ ${formatPace(pace)}`:'';

    if (fastLaps.length === 0) {
      return `${toKm(totalDistance)}km${paceText}`;
    }

    const avgLapDistance = sum(fastLaps.map(l => l.distance)) / fastLaps.length;
    return `${toKm(totalDistance)}km:\n${fastLaps.length} x ${toKm(avgLapDistance)}km${paceText}`;
  }

  return '';
}

export function buildDayInfo(sessions: Session[]): string {
  return sessions.map(buildSessionInfo).filter(Boolean).join('\n');
}

export default function CalendarScreen() {
  const [calendarWorkoutInfos, setcalendarWorkoutInfos] =   useState<Record<string, string>>({});

  const [current, setCurrent] = useState(new Date());
  const [byDate, setByDate] = useState<Record<string, Session[]>>({});
  const [types, setTypes] = useState<WorkoutType[]>([]);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
const panResponder = useRef(
  PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => {
      // Nur horizontale Wischgesten abfangen, vertikales Scrollen der Wochen nicht blockieren
      return Math.abs(gesture.dx) > 20 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2;
    },
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dx < -40) {
        // nach links wischen → nächster Monat
        setCurrent(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
      } else if (gesture.dx > 40) {
        // nach rechts wischen → vorheriger Monat
        setCurrent(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
      }
    },
  })
).current;
  useFocusEffect(
    useCallback(() => {
      (async () => {
        const [sessions, workoutTypes, calendarInfos] = await Promise.all([loadAllWorkouts(), loadWorkoutTypes(), loadCalendarWorkoutInfo()]);
        setByDate(groupSessionsByDate(sessions));
        setTypes(workoutTypes);
        setcalendarWorkoutInfos(calendarInfos);

      })();
    }, [])
  );

  const year = current.getFullYear();
  const month = current.getMonth();
  const weeks = getMonthGrid(year, month);
  const reloadCalendarInfos = useCallback(async () => {
  setcalendarWorkoutInfos(await loadCalendarWorkoutInfo());
}, []);

  const colorFor = (name: string) => types.find(t => t.name === name)?.color ?? COLORS.accent;

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <View style={styles.header}>
        <Pressable onPress={() => setCurrent(new Date(year, month - 1, 1))}>
          <Text style={styles.nav}>‹</Text>
        </Pressable>
        <Text style={styles.title}>{current.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</Text>
        <Pressable onPress={() => setCurrent(new Date(year, month + 1, 1))}>
          <Text style={styles.nav}>›</Text>
        </Pressable>
      </View>

      <ScrollView {...panResponder.panHandlers}>
        {weeks.map((week, wi) => {
          const sessionsThisWeek = week.flatMap(d => byDate[dateKey(d)] ?? []);
          return (
            <View key={wi} style={styles.weekRow}>
              {week.map(day => {
                const key = dateKey(day);
                const daySessions = byDate[key] ?? [];
                const inMonth = day.getMonth() === month;
                return (
                  <Pressable
                    key={key}
                    style={[styles.dayCell, !inMonth && { opacity: 0.35 }]}
                    onPress={() => setSelectedDate(key)}
                  >
                    <Text style={styles.dayNumber}>{day.getDate()}</Text>
                    {daySessions.map(s => (
                      <View key={s.id} style={[styles.dot, { backgroundColor: colorFor(s.name) }]}>
                        <Text style={styles.dotText} numberOfLines={1}>
                          {s.name.split(' ')[1] ?? s.name} 
                        </Text>
                        {key && (
                        <Text style={styles.dotText} >
                          {calendarWorkoutInfos[key] || buildSessionInfo(s)}
                        </Text>
                        )}
                      </View> 
                    ))}
                  </Pressable>
                );
              })}
              <View style={styles.weekSummary}>
                <View style={styles.weekSummarySport}>
                  <FontAwesome5 name={'running'} style={styles.ionicon}/>
                  <Text style={styles.weekSummaryEnetry}>{(weekDistance(sessionsThisWeek, "running") / 1000).toFixed(1)}</Text>
                  <Text style={styles.weekSummaryEnetry}>{weekDuration(sessionsThisWeek, "running")}</Text>
                </View>
                <View>
                  <Ionicons name={'bicycle-outline'} style={styles.bike}/>
                  <Text style={styles.weekSummaryEnetry}>{(weekDistance(sessionsThisWeek, "bike") / 1000).toFixed(1)} </Text>
                  <Text style={styles.weekSummaryEnetry}>
                     {weekDuration(sessionsThisWeek, "bike")}</Text>
                </View>
              </View>
            </View>
          );
        })}
      </ScrollView>
 
      {selectedDate && (
        <DayDetailSheet
          date={selectedDate}
          sessions={byDate[selectedDate] ?? []}
          onClose={() => setSelectedDate(null)}
            onSaved={reloadCalendarInfos}

        />
      )}
    </View>
  );
}



function DayDetailSheet({ date, sessions, onClose, onSaved }: {
  date: string; sessions: Session[]; onClose: () => void; onSaved: () => void;
}) {
  const [note, setNote] = useState('');
  const [workoutInfo, setWorkoutInfo] = useState('');

  useEffect(() => {
    loadDayNotes().then(notes => setNote(notes[date] ?? ''));
    loadCalendarWorkoutInfo().then(infos => setWorkoutInfo(infos[date] ?? ''));
  }, [date]);

  const saveAll = async () => {
    await saveDayNote(date, note);
    await saveCalendarWorkoutInfo(date, workoutInfo);
    onSaved();
  };

  const handleClose = async () => {
    await saveAll();
    onClose();
  };
  return (
    <View style={styles.sheet}>
      <View style={styles.sheetHeader}>
        <Text style={styles.sheetTitle}>{new Date(date).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
        <Pressable onPress={handleClose}><Ionicons name="close" size={24} color={COLORS.text} /></Pressable>
      </View>

      {sessions.length === 0 && <Text style={styles.muted}>No workout on this day.</Text>}

      {sessions.map(s => {
        const distanceKm = (s.laps.reduce((a, l) => a + (l.distance ?? 0), 0) / 1000).toFixed(2);
        return (
          <Pressable
            key={s.id}
            style={styles.sessionRow}
            onPress={async () => {
              await handleClose();
              router.push({ pathname: '/detail', params: { sessionId: s.id } }); 
             }}
          >
            <Text style={styles.sessionType}>{s.name}</Text>
            <Text style={styles.sessionDistance}>{distanceKm} km</Text>
            <Ionicons name="chevron-forward" size={18} color={COLORS.muted} />
          </Pressable>
        );
      })}

      <Text style={styles.label1}>Notes</Text>
      <TextInput
        style={styles.notesInput1}
        multiline
        value={note}
        onChangeText={setNote}
        onBlur={() => saveDayNote(date, note)}
        placeholder="Add a note for this day..."
        placeholderTextColor={COLORS.muted}
      />

      <Text style={styles.label2}>Additional workout info</Text>
      <TextInput
        style={styles.notesInput2}
        multiline
        value={workoutInfo}
        onChangeText={setWorkoutInfo}
        onBlur={() => saveCalendarWorkoutInfo(date, workoutInfo)}
        placeholder="Add additional info which is shown in the calendar"
        placeholderTextColor={COLORS.muted}
      />
    </View>
  );
}


const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 50,
    paddingBottom: 8,
  },
  nav: {
    color: COLORS.accent,
    fontSize: 28,
    fontWeight: '600',
    paddingHorizontal: 12,
  },
  title: {
    color: COLORS.text,
    fontSize: 18,
    fontWeight: '600',
  },
  weekRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2A2A2A',
  },
  dayCell: {
    flex: 1,
    minHeight: 70,
    padding: 1.5,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: '#2A2A2A',
  },
  dayNumber: {
    color: COLORS.muted,
    fontSize: 12,
    marginBottom: 2,
  },
  dot: {
    borderRadius: 4,
    paddingHorizontal: 2,
    paddingVertical: 2,
    marginBottom: 2,
  },
  dotText: {
    color: '#0D0D0D',
    fontSize: 8,
    fontWeight: '600',
  },
  weekSummary: {
    flexDirection:"row",
    width: 80,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.card,
  },
  weekSummarySport: {
    alignItems: "center",
    paddingRight: 15,

  },
  weekLabel: {
    color: COLORS.muted,
    fontSize: 10,
  },
  weekValue: {
    color: COLORS.accent,
    fontSize: 13,
    fontWeight: '700',
  },

  // DayDetailSheet
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    maxHeight: '70%',
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  sheetTitle: {
    color: COLORS.text,
    fontSize: 17,
    fontWeight: '600',
  },
  muted: {
    color: COLORS.muted,
    fontSize: 14,
    marginBottom: 12,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#242424',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
  },
  sessionType: {
    flex: 1,
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '500',
  },
  sessionDistance: {
    color: COLORS.accent,
    fontSize: 14,
    marginRight: 8,
  },
  label1: {
    color: COLORS.muted,
    fontSize: 12,
    marginTop: 12,
    marginBottom: 6,
  },
  label2: {
    color: COLORS.muted,
    fontSize: 12,
    marginTop: 12,
    paddingBottom: 6,
  },
  notesInput1: {
    backgroundColor: '#242424',
    color: COLORS.text,
    borderRadius: 10,
    padding: 12,
    minHeight: 80,
    textAlignVertical: 'top',
    fontSize: 14,
    },
    notesInput2: {
    backgroundColor: '#242424',
    color: COLORS.text,
    borderRadius: 10,
    padding: 12,
    paddingBottom:100,
    marginBottom: 200,
    minHeight: 80,
    textAlignVertical: 'top',
    fontSize: 14,
    },
    ionicon: {
      color: COLORS.muted,
      fontSize:14,
      paddingBottom:5
    },
    bike: {
      color: COLORS.muted,
      fontSize:18,
      fontWeight:800,
      paddingBottom:3

    },
    weekSummaryEnetry:{
      color: COLORS.muted,
      fontSize: 14,
            fontWeight:800

  },
    
})