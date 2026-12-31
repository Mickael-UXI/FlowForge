'use client';

import { listFields } from '@flowforge/engine';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { formatJson } from '@/lib/format';

export interface FieldErrors {
  /** Message for a config key, such as `path` or `cases.0.value`. */
  get: (field: string) => string | undefined;
}

export function FieldError({ message }: { message?: string }) {
  return message ? (
    <small className="error-text" role="alert">
      {message}
    </small>
  ) : null;
}

/** JSON textarea that only hands over values that parse to an object. */
export function JsonField({
  label,
  value,
  onChange,
  name,
  help,
  disabled,
}: {
  label: string;
  value: unknown;
  onChange: (value: Record<string, unknown>) => void;
  name: string;
  help?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(() => formatJson(value ?? {}));
  const [error, setError] = useState('');
  const emitted = useRef(JSON.stringify(value ?? {}));

  useEffect(() => {
    const outside = JSON.stringify(value ?? {});
    // Only an outside change (undo, restore) replaces what is being typed.
    if (outside === emitted.current) return;
    emitted.current = outside;
    setText(formatJson(value ?? {}));
    setError('');
  }, [value]);

  return (
    <label className="field">
      <span>{label}</span>
      <textarea
        className="input mono"
        data-field={name}
        rows={7}
        spellCheck={false}
        value={text}
        disabled={disabled}
        aria-invalid={Boolean(error)}
        onChange={(event) => {
          setText(event.target.value);
          try {
            const parsed: unknown = JSON.parse(event.target.value);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Use um objeto, entre chaves.');
            emitted.current = JSON.stringify(parsed);
            setError('');
            onChange(parsed as Record<string, unknown>);
          } catch (failure) {
            setError(failure instanceof SyntaxError ? 'JSON incompleto ou inválido.' : (failure as Error).message);
          }
        }}
      />
      {help ? <small>{help}</small> : null}
      <FieldError message={error} />
    </label>
  );
}

/** Path into the data, with the fields of the sample as suggestions. */
export function PathField({
  label,
  value,
  sample,
  onChange,
  name,
  error,
  disabled,
}: {
  label: string;
  value: string;
  sample: unknown;
  onChange: (value: string) => void;
  name: string;
  error?: string;
  disabled?: boolean;
}) {
  const list = useId();
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input mono"
        data-field={name}
        list={list}
        value={value}
        disabled={disabled}
        aria-invalid={Boolean(error)}
        onChange={(event) => onChange(event.target.value)}
      />
      <datalist id={list}>
        {listFields(sample).map((field) => (
          <option key={field.path} value={field.path}>
            {field.type}
          </option>
        ))}
      </datalist>
      <FieldError message={error} />
    </label>
  );
}

/** Name and value rows that become an object. Rows without a name are not saved. */
export function PairsField({
  legend,
  value,
  onChange,
  keyLabel,
  valueLabel,
  suggestions,
  name,
  error,
  disabled,
}: {
  legend: string;
  value: Record<string, string> | undefined;
  onChange: (value: Record<string, string>) => void;
  keyLabel: string;
  valueLabel: string;
  suggestions?: unknown;
  name: string;
  error?: string;
  disabled?: boolean;
}) {
  const list = useId();
  const toRows = (source: Record<string, string> | undefined) => Object.entries(source ?? {});
  const toObject = (rows: [string, string][]) => Object.fromEntries(rows.filter(([key]) => key));
  const [rows, setRows] = useState<[string, string][]>(() => toRows(value));

  useEffect(() => {
    setRows((current) => (JSON.stringify(toObject(current)) === JSON.stringify(value ?? {}) ? current : toRows(value)));
  }, [value]);

  const update = (next: [string, string][]) => {
    setRows(next);
    onChange(toObject(next));
  };

  return (
    <fieldset className="pairs" data-field={name} tabIndex={-1} disabled={disabled}>
      <legend>{legend}</legend>
      {rows.map(([key, item], index) => (
        <div className="pair" key={index}>
          <input
            className="input mono"
            aria-label={`${keyLabel} ${index + 1}`}
            placeholder={keyLabel}
            value={key}
            onChange={(event) => update(rows.map((row, at) => (at === index ? [event.target.value, row[1]] : row)))}
          />
          <input
            className="input mono"
            aria-label={`${valueLabel} ${index + 1}`}
            placeholder={valueLabel}
            list={suggestions === undefined ? undefined : list}
            value={item}
            onChange={(event) => update(rows.map((row, at) => (at === index ? [row[0], event.target.value] : row)))}
          />
          <button type="button" className="btn btn-quiet btn-icon" onClick={() => update(rows.filter((_, at) => at !== index))}>
            <Trash2 size={16} aria-hidden="true" />
            <span className="sr-only">Remover linha {index + 1}</span>
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-quiet" onClick={() => setRows([...rows, ['', '']])}>
        <Plus size={16} aria-hidden="true" />
        Adicionar
      </button>
      {suggestions === undefined ? null : (
        <datalist id={list}>
          {listFields(suggestions).map((field) => (
            <option key={field.path} value={field.path} />
          ))}
        </datalist>
      )}
      <FieldError message={error} />
    </fieldset>
  );
}
