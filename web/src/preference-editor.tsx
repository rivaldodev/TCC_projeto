import { useState } from 'react';
import { Api, preferenceSchema } from './api';
import type { Category, Preference } from './api';
import { ErrorNotice, Modal, Options, preferenceTypes, useAction } from './ui';
import { minuteTime, timeMinute } from './time';

export function PreferenceEditor({
  api,
  value,
  categories,
  close,
  saved,
}: {
  api: Api;
  value: Preference | null;
  categories: Category[];
  close: () => void;
  saved: () => void;
}) {
  const [type, setType] = useState(value?.type ?? 'PREFERRED_WINDOW');
  const [categoryId, setCategoryId] = useState(value?.categoryId ?? '');
  const [enabled, setEnabled] = useState(value?.enabled ?? true);
  const [days, setDays] = useState(value?.daysOfWeek ?? [1, 2, 3, 4, 5]);
  const [start, setStart] = useState(minuteTime(value?.startMinute ?? 540));
  const [end, setEnd] = useState(minuteTime(value?.endMinute ?? 1080));
  const [gap, setGap] = useState(value?.minimumGapMinutes ?? 15);
  const [text, setText] = useState(value?.constraintText ?? '');
  const action = useAction();
  const window = type === 'PREFERRED_WINDOW' || type === 'AVOID_WINDOW';
  return (
    <Modal
      title={value ? 'Editar preferência' : 'Nova preferência'}
      close={() => {
        if (!action.busy) close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            if (
              window &&
              (!days.length || timeMinute(start) >= timeMinute(end))
            )
              throw new Error(
                'Selecione ao menos um dia e um horário final posterior ao inicial.',
              );
            const payload = {
              type,
              categoryId: categoryId || null,
              enabled,
              ...(window
                ? {
                    daysOfWeek: days,
                    startMinute: timeMinute(start),
                    endMinute: timeMinute(end),
                  }
                : {}),
              ...(type === 'MINIMUM_GAP' ? { minimumGapMinutes: gap } : {}),
              ...(type === 'ADDITIONAL_CONSTRAINT'
                ? { constraintText: text }
                : {}),
            };
            await api.request(
              value ? `/preferences/${value.id}` : '/preferences',
              preferenceSchema,
              value ? 'PUT' : 'POST',
              payload,
            );
            saved();
            close();
          });
        }}
      >
        <fieldset className="form-fields" disabled={action.busy}>
          <label>
            Tipo
            <select
              value={type}
              onChange={(event) =>
                setType(event.target.value as Preference['type'])
              }
            >
              <Options values={preferenceTypes} />
            </select>
          </label>
          <label>
            Categoria
            <select
              required={type === 'PRIORITY_CATEGORY'}
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
            >
              <option value="">
                {type === 'PRIORITY_CATEGORY'
                  ? 'Selecione uma categoria'
                  : 'Todas as categorias'}
              </option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          {window && (
            <>
              <fieldset>
                <legend>Dias da semana</legend>
                <div className="weekdays">
                  {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map(
                    (day, index) => (
                      <label className="check" key={day}>
                        <input
                          type="checkbox"
                          checked={days.includes(index)}
                          onChange={(event) =>
                            setDays((current) =>
                              event.target.checked
                                ? [...current, index].sort()
                                : current.filter((item) => item !== index),
                            )
                          }
                        />
                        {day}
                      </label>
                    ),
                  )}
                </div>
              </fieldset>
              <div className="form-row">
                <label>
                  Início
                  <input
                    required
                    type="time"
                    value={start}
                    onChange={(event) => setStart(event.target.value)}
                  />
                </label>
                <label>
                  Fim
                  <input
                    required
                    pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00"
                    title="HH:MM, de 00:00 a 24:00"
                    value={end}
                    onChange={(event) => setEnd(event.target.value)}
                  />
                </label>
              </div>
              <p className="hint">
                Horários locais do seu fuso. Para intervalos que atravessam a
                meia-noite, cadastre duas preferências.
              </p>
            </>
          )}
          {type === 'MINIMUM_GAP' && (
            <label>
              Intervalo (minutos)
              <input
                required
                type="number"
                min={0}
                max={1440}
                value={gap}
                onChange={(event) => setGap(Number(event.target.value))}
              />
            </label>
          )}
          {type === 'ADDITIONAL_CONSTRAINT' && (
            <label>
              Restrição
              <textarea
                required
                rows={4}
                maxLength={2000}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            Preferência ativa
          </label>
        </fieldset>
        <ErrorNotice message={action.error} />
        <footer>
          <button type="button" disabled={action.busy} onClick={close}>
            Cancelar
          </button>
          <button className="primary" disabled={action.busy}>
            {action.busy ? 'Salvando…' : 'Salvar preferência'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
