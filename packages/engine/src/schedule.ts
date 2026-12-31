/**
 * Five field cron with IANA time zones. Policy around daylight saving changes:
 * a local time that does not exist is skipped, and a repeated local time runs
 * once, at its first occurrence.
 */
export interface CronFields {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

const WEEKDAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** How far ahead the search goes before giving up on impossible dates. */
const SEARCH_DAYS = 366 * 5;
const DAY_MS = 86_400_000;

function parseField(text: string, min: number, max: number, names: string[] = [], nameBase = 0): Set<number> {
  const values = new Set<number>();
  const number = (token: string): number => {
    const named = names.indexOf(token.toUpperCase());
    if (named >= 0) return named + nameBase;
    if (!/^\d+$/.test(token)) throw new Error(`Valor inválido no cron: "${token}"`);
    const value = Number(token);
    if (value < min || value > max) throw new Error(`Valor fora do intervalo ${min}-${max}: "${token}"`);
    return value;
  };
  for (const part of text.split(',')) {
    const [range = '', stepText, ...rest] = part.split('/');
    if (rest.length) throw new Error(`Passo inválido no cron: "${part}"`);
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new Error(`Passo inválido no cron: "${part}"`);
    let from = min;
    let to = max;
    if (range !== '*') {
      const [first = '', last, ...extra] = range.split('-');
      if (extra.length) throw new Error(`Intervalo inválido no cron: "${part}"`);
      from = number(first);
      to = last === undefined ? (stepText === undefined ? from : max) : number(last);
      if (to < from) throw new Error(`Intervalo invertido no cron: "${part}"`);
    }
    for (let value = from; value <= to; value += step) values.add(value);
  }
  return values;
}

export function parseCron(expression: string): CronFields {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('A expressão precisa de 5 campos: minuto hora dia mês dia-da-semana');
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts as [string, string, string, string, string];
  const weekdays = parseField(dayOfWeek, 0, 7, WEEKDAY_NAMES);
  if (weekdays.delete(7)) weekdays.add(0);
  return {
    minutes: parseField(minute, 0, 59),
    hours: parseField(hour, 0, 23),
    daysOfMonth: parseField(dayOfMonth, 1, 31),
    months: parseField(month, 1, 12, MONTH_NAMES, 1),
    daysOfWeek: weekdays,
    dayOfMonthRestricted: dayOfMonth !== '*',
    dayOfWeekRestricted: dayOfWeek !== '*',
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string): Intl.DateTimeFormat {
  let found = formatters.get(timezone);
  if (!found) {
    found = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timezone, found);
  }
  return found;
}

export function isValidTimezone(timezone: string): boolean {
  if (!timezone || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(timezone)) return false;
  try {
    formatter(timezone);
    return true;
  } catch {
    return false;
  }
}

/** Wall clock time in the zone, expressed as if it were UTC. */
function wallClock(instant: number, timezone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatter(timezone).formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!);
}

/** The earliest instant showing that wall time, or undefined when clocks skipped it. */
function toInstant(wall: number, timezone: string): number | undefined {
  const offsets = new Set(
    [wall - DAY_MS, wall, wall + DAY_MS].map((probe) => wallClock(probe, timezone) - probe),
  );
  const matches = [...offsets]
    .map((offset) => wall - offset)
    .filter((instant) => wallClock(instant, timezone) === wall)
    .sort((a, b) => a - b);
  return matches[0];
}

function dayMatches(fields: CronFields, date: Date): boolean {
  if (!fields.months.has(date.getUTCMonth() + 1)) return false;
  const monthDay = fields.daysOfMonth.has(date.getUTCDate());
  const weekDay = fields.daysOfWeek.has(date.getUTCDay());
  if (fields.dayOfMonthRestricted && fields.dayOfWeekRestricted) return monthDay || weekDay;
  return monthDay && weekDay;
}

function* occurrences(expression: string, timezone: string, after: number): Generator<number> {
  const fields = parseCron(expression);
  const hours = [...fields.hours].sort((a, b) => a - b);
  const minutes = [...fields.minutes].sort((a, b) => a - b);
  const startDay = Math.floor(wallClock(after, timezone) / DAY_MS) - 1;
  for (let offset = 0; offset <= SEARCH_DAYS; offset += 1) {
    const midnight = (startDay + offset) * DAY_MS;
    if (!dayMatches(fields, new Date(midnight))) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        const instant = toInstant(midnight + hour * 3_600_000 + minute * 60_000, timezone);
        if (instant !== undefined && instant > after) yield instant;
      }
    }
  }
}

export function nextOccurrences(expression: string, timezone: string, after: Date, count: number): Date[] {
  const result: Date[] = [];
  for (const instant of occurrences(expression, timezone, after.getTime())) {
    result.push(new Date(instant));
    if (result.length >= count) break;
  }
  return result;
}

/** Occurrences in (from, until]: the total and the latest `keep` of them. */
export function occurrencesBetween(expression: string, timezone: string, from: Date, until: Date, keep = 1) {
  const latest: Date[] = [];
  let total = 0;
  for (const instant of occurrences(expression, timezone, from.getTime())) {
    if (instant > until.getTime()) break;
    total += 1;
    latest.push(new Date(instant));
    if (latest.length > keep) latest.shift();
  }
  return { total, latest };
}

const pad = (value: number) => String(value).padStart(2, '0');
const WEEKDAY_LABELS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export function describeSchedule(expression: string): string {
  const [minute = '', hour = '', dayOfMonth = '', month = '', dayOfWeek = ''] = expression.trim().split(/\s+/);
  const fallback = `Expressão cron ${expression}`;
  if (month !== '*') return fallback;
  const everyMinutes = /^\*\/(\d+)$/.exec(minute);
  if (hour === '*' && dayOfMonth === '*' && dayOfWeek === '*') {
    if (minute === '*') return 'A cada minuto';
    if (everyMinutes) return `A cada ${everyMinutes[1]} minutos`;
    if (/^\d+$/.test(minute)) return `A cada hora, no minuto ${Number(minute)}`;
  }
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour)) return fallback;
  const time = `${pad(Number(hour))}:${pad(Number(minute))}`;
  if (dayOfMonth === '*' && dayOfWeek === '*') return `Todos os dias às ${time}`;
  if (dayOfMonth === '*' && (dayOfWeek === '1-5' || dayOfWeek.toUpperCase() === 'MON-FRI')) return `De segunda a sexta às ${time}`;
  if (dayOfMonth === '*' && /^[0-7]$/.test(dayOfWeek)) {
    const day = Number(dayOfWeek) % 7;
    const article = day === 0 || day === 6 ? 'Todo' : 'Toda';
    return `${article} ${WEEKDAY_LABELS[day]} às ${time}`;
  }
  if (dayOfWeek === '*' && /^\d+$/.test(dayOfMonth)) return `Todo dia ${Number(dayOfMonth)} do mês às ${time}`;
  return fallback;
}

export type SchedulePreset =
  | { kind: 'minutes'; every: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekdays'; time: string }
  | { kind: 'weekly'; day: number; time: string };

export function presetToCron(preset: SchedulePreset): string {
  if (preset.kind === 'minutes') return `*/${preset.every} * * * *`;
  const [hour = '0', minute = '0'] = preset.time.split(':');
  const base = `${Number(minute)} ${Number(hour)} * *`;
  if (preset.kind === 'daily') return `${base} *`;
  if (preset.kind === 'weekdays') return `${base} 1-5`;
  return `${base} ${preset.day}`;
}
