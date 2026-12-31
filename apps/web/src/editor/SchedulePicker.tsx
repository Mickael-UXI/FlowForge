'use client';

import { presetToCron, type SchedulePreset } from '@flowforge/engine';
import { useEffect, useState } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api } from '@/lib/api';
import { formatDateInZone } from '@/lib/format';
import { FieldError, type FieldErrors } from './fields';

const PREVIEW_DELAY_MS = 350;
const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

type Kind = SchedulePreset['kind'] | 'custom';

/** Reads the simple choices back from a cron expression, or says it is custom. */
export function readPreset(cron: string): { kind: Kind; every: number; time: string; day: number } {
  const base = { every: 15, time: '09:00', day: 1 };
  const [minute = '', hour = '', dayOfMonth, month, dayOfWeek = ''] = cron.trim().split(/\s+/);
  if (dayOfMonth !== '*' || month !== '*') return { ...base, kind: 'custom' };
  const step = /^\*\/(\d+)$/.exec(minute);
  if (step && hour === '*' && dayOfWeek === '*') return { ...base, kind: 'minutes', every: Number(step[1]) };
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour)) return { ...base, kind: 'custom' };
  const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
  if (dayOfWeek === '*') return { ...base, kind: 'daily', time };
  if (dayOfWeek === '1-5') return { ...base, kind: 'weekdays', time };
  if (/^\d$/.test(dayOfWeek)) return { ...base, kind: 'weekly', time, day: Number(dayOfWeek) % 7 };
  return { ...base, kind: 'custom' };
}

interface Props {
  config: Record<string, unknown>;
  set: (patch: Record<string, unknown>, key: string) => void;
  errors: FieldErrors;
  disabled?: boolean;
}

export function SchedulePicker({ config, set, errors, disabled }: Props) {
  const cron = String(config.cron ?? '');
  const timezone = String(config.timezone ?? '');
  const current = readPreset(cron);
  const [custom, setCustom] = useState(current.kind === 'custom');
  const kind: Kind = custom ? 'custom' : current.kind;
  const [preview, setPreview] = useState<{ description: string; next: string[] } | null>(null);
  const [problem, setProblem] = useState('');
  const [zones] = useState(() => Intl.supportedValuesOf('timeZone'));

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // The server computes the same dates the scheduler will use.
      api<{ description: string; next: string[] }>('/v1/schedule/preview', {
        method: 'POST',
        body: { cron, timezone },
        signal: controller.signal,
      }).then(
        (result) => {
          setPreview(result);
          setProblem('');
        },
        (failure: ApiFailure) => {
          if (failure.name === 'AbortError') return;
          setPreview(null);
          setProblem(failure.message);
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [cron, timezone]);

  const apply = (preset: SchedulePreset) => set({ cron: presetToCron(preset) }, 'cron');
  const choose = (next: Kind) => {
    setCustom(next === 'custom');
    if (next === 'minutes') apply({ kind: 'minutes', every: current.every });
    else if (next === 'daily' || next === 'weekdays') apply({ kind: next, time: current.time });
    else if (next === 'weekly') apply({ kind: 'weekly', day: current.day, time: current.time });
  };

  return (
    <div className="stack">
      <label className="field">
        <span>Frequência</span>
        <select className="input" value={kind} disabled={disabled} onChange={(event) => choose(event.target.value as Kind)}>
          <option value="minutes">A cada alguns minutos</option>
          <option value="daily">Todos os dias</option>
          <option value="weekdays">Dias úteis</option>
          <option value="weekly">Uma vez por semana</option>
          <option value="custom">Avançado (expressão cron)</option>
        </select>
      </label>
      {kind === 'minutes' ? (
        <label className="field">
          <span>Intervalo em minutos</span>
          <input
            className="input"
            type="number"
            min={1}
            max={59}
            value={current.every}
            disabled={disabled}
            onChange={(event) => apply({ kind: 'minutes', every: Number(event.target.value) || 1 })}
          />
        </label>
      ) : null}
      {kind === 'weekly' ? (
        <label className="field">
          <span>Dia da semana</span>
          <select
            className="input"
            value={current.day}
            disabled={disabled}
            onChange={(event) => apply({ kind: 'weekly', day: Number(event.target.value), time: current.time })}
          >
            {DAYS.map((label, index) => (
              <option key={label} value={index}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {kind === 'daily' || kind === 'weekdays' || kind === 'weekly' ? (
        <label className="field">
          <span>Horário local</span>
          <input
            className="input"
            type="time"
            value={current.time}
            disabled={disabled}
            onChange={(event) => {
              const time = event.target.value || current.time;
              apply(kind === 'weekly' ? { kind, day: current.day, time } : { kind, time });
            }}
          />
        </label>
      ) : null}
      {kind === 'custom' ? (
        <label className="field">
          <span>Expressão cron (minuto hora dia mês dia-da-semana)</span>
          <input
            className="input mono"
            data-field="cron"
            value={cron}
            disabled={disabled}
            onChange={(event) => set({ cron: event.target.value }, 'cron')}
          />
          <FieldError message={errors.get('cron')} />
        </label>
      ) : null}
      <label className="field">
        <span>Fuso horário</span>
        <select
          className="input"
          data-field="timezone"
          value={timezone}
          disabled={disabled}
          onChange={(event) => set({ timezone: event.target.value }, 'timezone')}
        >
          {zones.includes(timezone) ? null : <option value={timezone}>{timezone || 'Escolha'}</option>}
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
        <FieldError message={errors.get('timezone')} />
      </label>
      <label className="field">
        <span>Se o servidor estiver desligado no horário</span>
        <select className="input" value={String(config.missed)} disabled={disabled} onChange={(event) => set({ missed: event.target.value }, 'missed')}>
          <option value="skip">Pular a execução perdida</option>
          <option value="run_last">Executar só a última perdida</option>
        </select>
      </label>
      <label className="field">
        <span>Se a execução anterior ainda não terminou</span>
        <select className="input" value={String(config.overlap)} disabled={disabled} onChange={(event) => set({ overlap: event.target.value }, 'overlap')}>
          <option value="skip">Pular a nova</option>
          <option value="allow">Executar mesmo assim</option>
        </select>
      </label>
      <div className="notice" role="status">
        {preview ? (
          <>
            <p>
              <strong>{preview.description}</strong>
            </p>
            <p className="small">Próximas cinco execuções ({timezone}):</p>
            <ol className="small mono">
              {preview.next.map((date) => (
                <li key={date}>{formatDateInZone(date, timezone)}</li>
              ))}
            </ol>
            <p className="small muted">Horários que não existem na virada do horário de verão são pulados; os que se repetem rodam uma vez.</p>
          </>
        ) : (
          <p className="small">{problem || 'Calculando…'}</p>
        )}
      </div>
    </div>
  );
}
