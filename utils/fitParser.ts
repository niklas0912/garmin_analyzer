import { Lap, Session } from '@/utils/types';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { WorkoutType } from './types';

/** Interne Repräsentation eines FIT-Laps. */
type RawLap = {
  start?: number;
  end?: number;
  total_elapsed_time?: number;
  total_distance?: number;
  avg_heart_rate?: number;
  max_heart_rate?: number;
  avg_Power?: number;
  lap_trigger?: number;
  total_ascent?: number;
  total_descent?: number;
  isFast: boolean;
};

/** Messwerte eines Record-Eintrags (für fehlende Lap-Werte). */
type RawRecord = {
  t: number;
  dist?: number;
  hr?: number;
  power?: number;
};

/** Ein Feld innerhalb einer FIT Definition Message. */
type FitField = {
  fieldNum: number;
  fieldSize: number;
  baseType: number;
};

/** Definition einer lokalen FIT Message. */
type FitDefinition = {
  globalMsgNum: number;
  fields: FitField[];
  size: number;
  littleEndian: boolean;
};

/** Ergebnis des FIT-Parsers. */
type ParsedFit = {
  laps: RawLap[];
  sessionDate: Date | null;
  average_temp: number | null;
  avgHF: number | null;
  maxHF: number | null;
  avgPower: number | null;
  maxPower: number | null;
};

/**
 * Berechnet einen Faktor zur Umrechnung der tatsächlichen Pace
 * in eine Grade Adjusted Pace (GAP), nach dem Modell von Minetti.
 */
function gapFactor(gradePct: number): number {
  const g = gradePct / 100;

  const cost =
    155.4 * Math.pow(g, 5)
    - 30.4 * Math.pow(g, 4)
    - 43.3 * Math.pow(g, 3)
    + 46.3 * Math.pow(g, 2)
    + 19.5 * g
    + 3.6;

  return 3.6 / Math.max(cost, 0.1);
}

/** Formatiert Sekunden pro Meter als Pace "Minuten:Sekunden". */
export function formatPace(secPerMeter: number | null): string {
  if (secPerMeter === null || secPerMeter <= 0 || !isFinite(secPerMeter)) {
    return '--';
  }

  // Erst runden, damit nie "4:60" entsteht
  const secPerKm = Math.round(secPerMeter * 1000);
  const min = Math.floor(secPerKm / 60);
  const sec = secPerKm % 60;

  return `${min}:${sec.toString().padStart(2, '0')}`;
}

/** Liest einen einzelnen Wert aus einem DataView. */
function readFieldValue(
  view: DataView,
  offset: number,
  size: number,
  baseType: number,
  le: boolean
): number {
  try {
    switch (size) {
      case 1:
        return view.getUint8(offset);
      case 2:
        return view.getUint16(offset, le);
      case 4:
        // FIT Base Type 0x85 = signed int32
        if ((baseType & 0x9F) === 0x85) {
          return view.getInt32(offset, le);
        }
        return view.getUint32(offset, le);
      default:
        return 0;
    }
  } catch {
    return 0;
  }
}

/** Liest alle Felder einer Data Message als { fieldNum: Wert }. */
function readMessage(
  view: DataView,
  start: number,
  def: FitDefinition
): Record<number, number | undefined> {
  const values: Record<number, number | undefined> = {};
  let offset = start;

  for (const f of def.fields) {
    values[f.fieldNum] = readFieldValue(
      view, offset, f.fieldSize, f.baseType, def.littleEndian
    );
    offset += f.fieldSize;
  }

  return values;
}

/** Gibt den Wert nur zurück, wenn er vorhanden und gültig ist. */
function valid(value: number | undefined, invalid: number): number | undefined {
  return value === undefined || value === invalid ? undefined : value;
}

function defined(values: (number | undefined)[]): number[] {
  return values.filter((v): v is number => v !== undefined);
}

function mean(values: number[]): number | undefined {
  return values.length
    ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length)
    : undefined;
}

/** Ergänzt fehlende Lap-Werte aus den Records. */
function fillLapFromRecords(lap: RawLap, records: RawRecord[]): void {
  if (lap.start === undefined || lap.end === undefined) return;

  const inLap = records.filter(r => r.t >= lap.start! && r.t <= lap.end!);
  const dist = defined(inLap.map(r => r.dist));
  const hr = defined(inLap.map(r => r.hr));
  const power = defined(inLap.map(r => r.power));

  if (dist.length) {
    lap.total_distance ??= dist[dist.length - 1] - dist[0];
  }
  if (hr.length) {
    lap.avg_heart_rate ??= mean(hr);
    lap.max_heart_rate ??= hr.reduce((a, b) => Math.max(a, b));
  }
  if (power.length) {
    lap.avg_Power ??= mean(power);
  }
}

/** Parst den binären Inhalt einer FIT-Datei. */
function parseFit(buffer: ArrayBuffer): ParsedFit {
  const view = new DataView(buffer);
  let offset = view.getUint8(0); // Header-Größe

  const localDefs: Record<number, FitDefinition> = {};
  const laps: RawLap[] = [];
  const records: RawRecord[] = [];
  const temps: number[] = [];

  let sessionDate: Date | null = null;
  let sessionAscent: number | undefined;
  let avgHF: number | null = null;
  let maxHF: number | null = null;
  let avgPower: number | null = null;
  let maxPower: number | null = null;

  while (offset < buffer.byteLength - 2) {
    const recordHeader = view.getUint8(offset);
    offset += 1;

    // Compressed Timestamp Header: wird übersprungen
    if ((recordHeader & 0x80) !== 0) {
      const def = localDefs[(recordHeader >> 5) & 0x03];
      if (def) offset += def.size;
      continue;
    }

    const localMsgNum = recordHeader & 0x0F;

    /* Definition Message */
    if ((recordHeader & 0x40) !== 0) {
      offset += 1; // Reserved Byte

      const littleEndian = view.getUint8(offset) === 0;
      offset += 1;

      const globalMsgNum = view.getUint16(offset, littleEndian);
      offset += 2;

      const numFields = view.getUint8(offset);
      offset += 1;

      const fields: FitField[] = [];
      let size = 0;

      for (let i = 0; i < numFields; i++) {
        const fieldNum = view.getUint8(offset);
        const fieldSize = view.getUint8(offset + 1);
        const baseType = view.getUint8(offset + 2);
        offset += 3;

        fields.push({ fieldNum, fieldSize, baseType });
        size += fieldSize;
      }

      /* Developer Fields */
      if ((recordHeader & 0x20) !== 0) {
        const numDevFields = view.getUint8(offset);
        offset += 1;

        for (let i = 0; i < numDevFields; i++) {
          size += view.getUint8(offset + 1);
          offset += 3;
        }
      }

      localDefs[localMsgNum] = { globalMsgNum, fields, size, littleEndian };
      continue;
    }

    /* Data Message */
    const def = localDefs[localMsgNum];

    if (!def) {
      offset += 1;
      continue;
    }

    const msg = readMessage(view, offset, def);

    switch (def.globalMsgNum) {
      /* Record */
      case 20: {
        const temp = valid(msg[13], 0x7F);
        if (temp !== undefined) temps.push(temp);

        const dist = valid(msg[5], 0xFFFFFFFF);
        records.push({
          t: msg[253] ?? 0,
          dist: dist === undefined ? undefined : dist / 100,
          hr: valid(msg[3], 0xFF),
          power: valid(msg[7], 0xFFFF),
        });
        break;
      }

      /* Session */
      case 18: {
        const time = valid(msg[253], 0xFFFFFFFF);
        if (time) sessionDate = new Date((time + 631065600) * 1000);

        avgHF = valid(msg[16], 0xFF) ?? avgHF;
        maxHF = valid(msg[17], 0xFF) ?? maxHF;
        avgPower = valid(msg[20], 0xFFFF) ?? avgPower;
        maxPower = valid(msg[21], 0xFFFF) ?? maxPower;
        sessionAscent = valid(msg[22], 0xFFFF);
        break;
      }

      /* Lap */
      case 19: {
        const time = valid(msg[8], 0xFFFFFFFF);
        const dist = valid(msg[9], 0xFFFFFFFF);

        laps.push({
          isFast: false,
          start: valid(msg[2], 0xFFFFFFFF),
          end: valid(msg[253], 0xFFFFFFFF),
          total_elapsed_time: time === undefined ? undefined : time / 1000,
          total_distance: dist === undefined ? undefined : dist / 100,
          avg_heart_rate: valid(msg[15], 0xFF),
          max_heart_rate: valid(msg[16], 0xFF),
          avg_Power: valid(msg[19], 0xFFFF),
          total_ascent: valid(msg[21], 0xFFFF),
          total_descent: valid(msg[22], 0xFFFF),
          lap_trigger: valid(msg[24], 0xFF),
        });
        break;
      }
    }

    offset += def.size;
  }

  laps.forEach(lap => fillLapFromRecords(lap, records));

  // Bei nur einem Lap entspricht der Anstieg dem der Session
  if (laps.length === 1) {
    laps[0].total_ascent ??= sessionAscent;
  }

  const average_temp = temps.length
    ? temps.reduce((sum, t) => sum + t, 0) / temps.length
    : null;

  return { laps, sessionDate, average_temp, avgHF, maxHF, avgPower, maxPower };
}

/** Liest und parst eine FIT-Datei. */
export async function parseFitFile(
  uri: string,
  workout: WorkoutType
): Promise<Session> {
  const testFile = new File(uri);
  console.log('file exists', testFile.exists);
  console.log('file size', testFile.size);
  console.log('uri', uri);
  console.log('name', workout.name);

  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: 'base64',
  });

  const binaryString = atob(base64);
  const buffer = new ArrayBuffer(binaryString.length);
  const bytes = new Uint8Array(buffer);

  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i) & 0xff;
  }

  const {
    laps: rawLaps,
    sessionDate,
    average_temp,
    avgHF,
    maxHF,
    avgPower,
    maxPower,
  } = parseFit(buffer);

  const hrOrNull = (hr?: number) =>
    hr !== undefined && hr > 0 && hr < 220 ? Math.round(hr) : null;

  const laps: Lap[] = rawLaps.map(
    (lap: RawLap, i: number): Lap => ({
      index: i + 1,
      avgHr: hrOrNull(lap.avg_heart_rate),
      maxHr: hrOrNull(lap.max_heart_rate),
      avgPower: lap.avg_Power || null,
      pace:
        lap.total_elapsed_time !== undefined &&
        lap.total_distance !== undefined &&
        lap.total_distance > 0
          ? lap.total_elapsed_time / lap.total_distance
          : null,
      distance: lap.total_distance || 0,
      duration: lap.total_elapsed_time || 0,
      eUp: lap.total_ascent || 0,
      eDown: lap.total_descent || 0,
      isFast: false,
    })
  );

  return {
    name: workout.name,
    date: sessionDate || new Date(),
    laps,
    temperature: average_temp,
    id: `${workout.name}_${Date.now()}`,
    fitFileUri: uri,
    woType: workout,
    avgHF: avgHF || 0,
    maxHF: maxHF || 0,
    avgPower: avgPower || 0,
    maxPower: maxPower || 0,
  };
}

/** Wandelt eine Pace "Minuten:Sekunden" in Sekunden pro Meter um. */
export function parsePace(paceStr: string): number | null {
  const match = paceStr.trim().match(/^(\d+):(\d{1,2})$/);
  if (!match) return null;

  const min = parseInt(match[1], 10);
  const sec = parseInt(match[2], 10);
  if (sec >= 60) return null;

  return (min * 60 + sec) / 1000;
}