import { describe, expect, it } from 'vitest';
import { describeSchedule, isValidTimezone, nextOccurrences, occurrencesBetween, parseCron } from '../src';

const iso = (dates: Date[]) => dates.map((date) => date.toISOString());

describe('parseCron', () => {
  it('rejects anything that is not five valid fields', () => {
    for (const bad of ['* * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8', 'a b c d e', '*/0 * * * *']) {
      expect(() => parseCron(bad), bad).toThrow();
    }
  });

  it('accepts lists, ranges, steps and weekday names', () => {
    expect([...parseCron('*/15 9-11 * * MON-FRI').minutes]).toEqual([0, 15, 30, 45]);
    expect([...parseCron('0 8 * * 1,7').daysOfWeek].sort()).toEqual([0, 1]);
  });
});

describe('nextOccurrences', () => {
  it('computes weekdays at 09:00 in São Paulo', () => {
    // 2026-12-31 is a Thursday; 2027-01-02/03 is a weekend.
    const after = new Date('2026-12-31T12:00:00Z');
    expect(iso(nextOccurrences('0 9 * * 1-5', 'America/Sao_Paulo', after, 3))).toEqual([
      '2027-01-01T12:00:00.000Z',
      '2027-01-04T12:00:00.000Z',
      '2027-01-05T12:00:00.000Z',
    ]);
  });

  it('skips a local time that does not exist when clocks move forward', () => {
    // New York jumps from 02:00 to 03:00 on 2027-03-14.
    const after = new Date('2027-03-13T12:00:00Z');
    expect(iso(nextOccurrences('30 2 * * *', 'America/New_York', after, 2))).toEqual([
      '2027-03-15T06:30:00.000Z',
      '2027-03-16T06:30:00.000Z',
    ]);
  });

  it('runs a repeated local time once, at its first occurrence', () => {
    // New York repeats 01:00-02:00 on 2027-11-07.
    const after = new Date('2027-11-06T12:00:00Z');
    expect(iso(nextOccurrences('30 1 * * *', 'America/New_York', after, 2))).toEqual([
      '2027-11-07T05:30:00.000Z',
      '2027-11-08T06:30:00.000Z',
    ]);
    // Already past the first pass: the second pass must not fire again.
    expect(iso(nextOccurrences('30 1 * * *', 'America/New_York', new Date('2027-11-07T06:10:00Z'), 1))).toEqual([
      '2027-11-08T06:30:00.000Z',
    ]);
  });

  it('uses OR between day of month and weekday when both are restricted', () => {
    const after = new Date('2027-01-01T00:00:00Z');
    expect(iso(nextOccurrences('0 0 15 * 1', 'UTC', after, 3))).toEqual([
      '2027-01-04T00:00:00.000Z',
      '2027-01-11T00:00:00.000Z',
      '2027-01-15T00:00:00.000Z',
    ]);
  });

  it('returns nothing for impossible dates', () => {
    expect(nextOccurrences('0 0 30 2 *', 'UTC', new Date('2027-01-01T00:00:00Z'), 1)).toEqual([]);
  });
});

describe('occurrencesBetween', () => {
  it('lists missed instants and caps the list keeping the latest', () => {
    const from = new Date('2027-01-01T00:00:00Z');
    const until = new Date('2027-01-01T01:00:00Z');
    const result = occurrencesBetween('*/15 * * * *', 'UTC', from, until, 2);
    expect(iso(result.latest)).toEqual(['2027-01-01T00:45:00.000Z', '2027-01-01T01:00:00.000Z']);
    expect(result.total).toBe(4);
  });
});

describe('helpers', () => {
  it('validates IANA names and describes schedules in Portuguese', () => {
    expect(isValidTimezone('America/Sao_Paulo')).toBe(true);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
    expect(describeSchedule('0 9 * * 1-5')).toBe('De segunda a sexta às 09:00');
    expect(describeSchedule('*/15 * * * *')).toBe('A cada 15 minutos');
    expect(describeSchedule('0 8 * * 1')).toBe('Toda segunda-feira às 08:00');
    expect(describeSchedule('30 18 * * *')).toBe('Todos os dias às 18:30');
  });
});
