import { useEffect, useState } from 'react';
import { z } from 'zod';
import { errorText } from './api';
import { newIdempotencyKey } from './idempotency';
import type { Api, Category } from './api';
import {
  buildPlanRequest,
  planFailure,
  planRequestSchema,
  type PlanPeriod,
  type PlanRequest,
} from './plan-api';
import { showTime } from './time';
import { ErrorNotice, useAction, useFitRows } from './ui';

const periods: Record<PlanPeriod, string> = {
  TODAY: 'Hoje (a partir de agora)',
  TOMORROW: 'Amanhã',
  WEEK: 'Próximos 7 dias',
};

export function Planning({
  api,
  categories,
  zone,
}: {
  api: Api;
  categories: Category[];
  zone: string;
}) {
  const [period, setPeriod] = useState<PlanPeriod>('TOMORROW');
  const [focus, setFocus] = useState('');
  const [request, setRequest] = useState<PlanRequest | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [first, setFirst] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [pollError, setPollError] = useState('');
  const action = useAction();
  const pending =
    request?.status === 'PENDING' || request?.status === 'PROCESSING';

  useEffect(() => {
    let current = true;
    void api
      .request(
        '/plan-requests',
        z.object({ items: z.array(planRequestSchema) }),
      )
      .then((result) => {
        if (current) show(result.items[0] ?? null);
      })
      .catch((error: unknown) => {
        if (current) setLoadError(errorText(error));
      });
    return () => {
      current = false;
    };
  }, [api]);

  useEffect(() => {
    if (!request || !pending) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const id = request.id;
    async function poll() {
      try {
        const result = await api.request(
          `/recommendation-requests/${id}`,
          planRequestSchema,
        );
        if (!current) return;
        show(result);
        setPollError('');
        if (result.status === 'PENDING' || result.status === 'PROCESSING')
          timer = setTimeout(() => void poll(), 2000);
      } catch (error) {
        if (current) {
          setPollError(errorText(error));
          timer = setTimeout(() => void poll(), 5000);
        }
      }
    }
    timer = setTimeout(() => void poll(), 1500);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, request?.id, pending]);

  function show(next: PlanRequest | null) {
    setRequest(next);
    setFirst(0);
    const plan = next?.recommendation;
    setSelected(
      plan?.decision
        ? plan.selectedItems
        : (plan?.items.map((item) => item.index) ?? []),
    );
  }

  async function decide(decision: 'ACCEPTED' | 'REJECTED') {
    const plan = request?.recommendation;
    if (!request || !plan) return;
    await api.request(
      `/recommendations/${plan.id}/decision`,
      z.object({ decision: z.enum(['ACCEPTED', 'REJECTED']) }),
      'POST',
      decision === 'ACCEPTED'
        ? { decision, confirmed: true, items: selected }
        : { decision, confirmed: false },
    );
    show(
      await api.request(
        `/recommendation-requests/${request.id}`,
        planRequestSchema,
      ),
    );
  }

  const plan = request?.recommendation;
  const fit = useFitRows(48, 44);
  const total = plan?.items.length ?? 0;
  const pageSize = fit.rows || total;
  const start = pageSize > 0 ? Math.floor(first / pageSize) * pageSize : 0;
  const visible = plan?.items.slice(start, start + pageSize) ?? [];
  return (
    <section className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Recomendações</p>
          <h1>Planejar</h1>
        </div>
      </div>
      <p className="hint">
        O modelo sugere tarefas novas de 1 hora em horários livres calculados
        pelo sistema, a partir das suas categorias, preferências e hobbies.
        Nenhuma tarefa é criada sem a sua confirmação. Horários em {zone}.
      </p>
      {categories.length === 0 && (
        <p className="notice">
          Sem categorias cadastradas, as sugestões ficam sem categoria.
          Cadastre-as em Preferências e categorias.
        </p>
      )}
      <ErrorNotice message={loadError || pollError || action.error} />
      <form
        className="plan-form"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            show(
              await api.request(
                '/plan-requests',
                planRequestSchema,
                'POST',
                buildPlanRequest(period, zone, focus, newIdempotencyKey()),
              ),
            );
          });
        }}
      >
        <label>
          Período
          <select
            value={period}
            onChange={(event) => setPeriod(event.target.value as PlanPeriod)}
          >
            {Object.entries(periods).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          O que priorizar (opcional; orienta só o conteúdo, não os horários)
          <textarea
            rows={1}
            maxLength={500}
            value={focus}
            placeholder="Ex.: quero estudar mais para a prova de cálculo"
            onChange={(event) => setFocus(event.target.value)}
          />
        </label>
        <button className="primary" disabled={action.busy || pending}>
          {pending ? 'Gerando…' : 'Gerar sugestões'}
        </button>
      </form>
      {request && <PlanState request={request} />}
      {plan && plan.items.length > 0 && (
        <>
          <div className="fit" ref={fit.area}>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th aria-label="Selecionar" />
                    <th>Horário</th>
                    <th>Tarefa</th>
                    <th>Categoria</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item) => (
                    <tr key={item.index}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Incluir ${item.title}`}
                          disabled={Boolean(plan.decision) || action.busy}
                          checked={selected.includes(item.index)}
                          onChange={(event) =>
                            setSelected((current) =>
                              event.target.checked
                                ? [...current, item.index]
                                : current.filter(
                                    (index) => index !== item.index,
                                  ),
                            )
                          }
                        />
                      </td>
                      <td>{showTime(item.scheduledAt, zone)}</td>
                      <td className="task-title">{item.title}</td>
                      <td>{item.categoryName ?? 'Sem categoria'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {total > pageSize && (
            <div className="pagination">
              <span>
                {start + 1}–{start + visible.length} de {total} sugestões
              </span>
              <div>
                <button
                  disabled={start === 0}
                  onClick={() => setFirst(Math.max(0, start - pageSize))}
                >
                  Anterior
                </button>
                <button
                  disabled={start + pageSize >= total}
                  onClick={() => setFirst(start + pageSize)}
                >
                  Próxima
                </button>
              </div>
            </div>
          )}
          {plan.decision ? (
            <p role="status">
              {plan.decision === 'ACCEPTED'
                ? `${plan.selectedItems.length} tarefa(s) criada(s) na sua agenda.`
                : 'Plano descartado. Nenhuma tarefa foi criada.'}
            </p>
          ) : (
            <footer>
              <button
                disabled={action.busy}
                onClick={() => void action.run(() => decide('REJECTED'))}
              >
                Descartar plano
              </button>
              <button
                className="primary"
                disabled={action.busy || selected.length === 0}
                onClick={() => void action.run(() => decide('ACCEPTED'))}
              >
                Criar {selected.length} tarefa(s) selecionada(s)
              </button>
            </footer>
          )}
        </>
      )}
    </section>
  );
}

function PlanState({ request }: { request: PlanRequest }) {
  if (request.status === 'PENDING' || request.status === 'PROCESSING')
    return (
      <p role="status">
        Gerando sugestões. O modelo local costuma levar de 30 segundos a 2
        minutos.
      </p>
    );
  if (request.status === 'FAILED')
    return <p className="error">{planFailure(request.errorCode)}</p>;
  const plan = request.recommendation;
  if (!plan) return null;
  if (plan.items.length === 0)
    return (
      <p className="notice">
        Nenhuma sugestão válida para o período. Verifique se há horários livres
        entre 07:00 e 22:00 e se não há restrição em texto livre ativa nas
        preferências.
      </p>
    );
  return (
    <div>
      <h2>{plan.summary}</h2>
      <p className="subtext">
        {plan.justification}
        {plan.discardedItems > 0 &&
          ` ${plan.discardedItems} sugestão(ões) descartada(s) pelo validador.`}
      </p>
    </div>
  );
}
