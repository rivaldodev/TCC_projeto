import type { RecommendationFormValues } from './recommendation-api';

export function RecommendationForm({
  values,
  change,
  busy,
  submit,
}: {
  values: RecommendationFormValues;
  change: (values: RecommendationFormValues) => void;
  busy: boolean;
  submit: () => void;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset className="form-fields" disabled={busy}>
        <div className="form-row">
          <label>
            Buscar a partir de
            <input
              type="datetime-local"
              required
              value={values.from}
              onChange={(event) =>
                change({ ...values, from: event.target.value })
              }
            />
          </label>
          <label>
            Buscar até
            <input
              type="datetime-local"
              required
              value={values.to}
              onChange={(event) =>
                change({ ...values, to: event.target.value })
              }
            />
          </label>
        </div>
        <p className="hint">
          Escolha um período de até 14 dias. A duração e as restrições das
          tarefas serão preservadas.
        </p>
        <section aria-label="Indisponibilidades">
          <h4>Horários indisponíveis</h4>
          <p className="hint">
            Informe abaixo os períodos em que as tarefas não poderão ser
            realizadas.
          </p>
          {values.unavailable.map((period, index) => (
            <fieldset className="unavailable-period" key={index}>
              <legend>Período {index + 1}</legend>
              <div className="form-row">
                <label>
                  Início da indisponibilidade {index + 1}
                  <input
                    type="datetime-local"
                    required
                    value={period.from}
                    onChange={(event) =>
                      change({
                        ...values,
                        unavailable: values.unavailable.map((item, position) =>
                          position === index
                            ? { ...item, from: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  Fim da indisponibilidade {index + 1}
                  <input
                    type="datetime-local"
                    required
                    value={period.to}
                    onChange={(event) =>
                      change({
                        ...values,
                        unavailable: values.unavailable.map((item, position) =>
                          position === index
                            ? { ...item, to: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
              </div>
              <button
                type="button"
                className="quiet"
                onClick={() =>
                  change({
                    ...values,
                    unavailable: values.unavailable.filter(
                      (_, position) => position !== index,
                    ),
                  })
                }
              >
                Remover período {index + 1}
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            disabled={values.unavailable.length >= 20}
            onClick={() =>
              change({
                ...values,
                unavailable: [...values.unavailable, { from: '', to: '' }],
              })
            }
          >
            Adicionar indisponibilidade
          </button>
        </section>
        <label>
          Contexto adicional (opcional)
          <textarea
            rows={3}
            maxLength={2000}
            value={values.additionalContext}
            onChange={(event) =>
              change({ ...values, additionalContext: event.target.value })
            }
          />
        </label>
        <p className="notice">
          Texto livre será enviado ao modelo, mas não pode ser verificado
          automaticamente. Quando houver texto adicional ou uma preferência de
          restrição adicional ativa, propostas com alterações serão recusadas.
          Para obter alterações verificáveis, informe os horários nos campos
          estruturados.
        </p>
      </fieldset>
      <footer>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Enviando…' : 'Solicitar recomendação'}
        </button>
      </footer>
    </form>
  );
}
