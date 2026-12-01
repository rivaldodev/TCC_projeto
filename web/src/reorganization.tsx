import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Api, errorText } from './api';
import { newIdempotencyKey } from './idempotency';
import type { Task } from './api';
import {
  buildRecommendationRequest,
  recommendationRequestSchema,
} from './recommendation-api';
import type {
  RecommendationFormValues,
  RecommendationRequest,
} from './recommendation-api';
import { RecommendationForm } from './recommendation-form';
import { RecommendationResult } from './recommendation-result';
import { localInput } from './time';
import { ErrorNotice, Modal, useAction } from './ui';

const stateLabels = {
  PENDING: 'Pendente — aguardando processamento',
  PROCESSING: 'Em processamento',
  COMPLETED: 'Concluída',
  FAILED: 'Falhou',
};

export function Reorganization({
  api,
  task,
  zone,
  close,
  saved,
}: {
  api: Api;
  task: Task;
  zone: string;
  close: () => void;
  saved: () => void;
}) {
  const [values, setValues] = useState<RecommendationFormValues>(() => {
    const start = Date.now() + 60000;
    return {
      from: localInput(new Date(start).toISOString(), zone),
      to: localInput(new Date(start + 7 * 86400000).toISOString(), zone),
      unavailable: [],
      additionalContext: '',
    };
  });
  const [key, setKey] = useState(() => newIdempotencyKey());
  const [request, setRequest] = useState<RecommendationRequest | null>(null);
  const [history, setHistory] = useState<RecommendationRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [pollError, setPollError] = useState('');
  const action = useAction();
  const pending =
    request?.status === 'PENDING' || request?.status === 'PROCESSING';
  useEffect(() => {
    let current = true;
    void api
      .request(
        `/recommendation-requests?taskId=${task.id}`,
        z.object({ items: z.array(recommendationRequestSchema) }),
      )
      .then((result) => {
        if (!current) return;
        setHistory(result.items);
        setRequest(result.items[0] ?? null);
      })
      .catch((error: unknown) => {
        if (current) setLoadError(errorText(error));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [api, task.id]);

  useEffect(() => {
    if (!request || !pending) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const id = request.id;
    async function poll() {
      try {
        const result = await api.request(
          `/recommendation-requests/${id}`,
          recommendationRequestSchema,
        );
        if (!current) return;
        setRequest(result);
        setHistory((items) =>
          items.map((item) => (item.id === result.id ? result : item)),
        );
        setPollError('');
        if (result.status === 'PENDING' || result.status === 'PROCESSING')
          timer = setTimeout(() => void poll(), 1500);
      } catch (error) {
        if (current) {
          setPollError(errorText(error));
          timer = setTimeout(() => void poll(), 5000);
        }
      }
    }
    timer = setTimeout(() => void poll(), 1000);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, request?.id, pending]);

  async function reload() {
    if (!request) return;
    const result = await api.request(
      `/recommendation-requests/${request.id}`,
      recommendationRequestSchema,
    );
    setRequest(result);
    setHistory((items) =>
      items.map((item) => (item.id === result.id ? result : item)),
    );
    setPollError('');
  }
  return (
    <Modal
      title="Reorganizar tarefa"
      close={() => {
        if (!action.busy) close();
      }}
    >
      <h3>{task.title}</h3>
      <p className="hint">
        Horários em {zone}. Solicitar uma recomendação não altera suas tarefas.
      </p>
      <ErrorNotice message={loadError || pollError || action.error} />
      {loading ? (
        <p role="status">Consultando solicitações anteriores…</p>
      ) : (
        <>
          {history.length > 0 && (
            <label>
              Solicitações desta tarefa
              <select
                disabled={action.busy}
                value={request?.id ?? ''}
                onChange={(event) => {
                  setRequest(
                    history.find((item) => item.id === event.target.value) ??
                      null,
                  );
                  setPollError('');
                }}
              >
                <option value="">Nova solicitação</option>
                {history.map((item, index) => (
                  <option key={item.id} value={item.id}>
                    {index + 1}. {stateLabels[item.status]} ·{' '}
                    {item.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {request ? (
            <>
              <p role="status" className="notice">
                <strong>Estado: {stateLabels[request.status]}</strong>
                {pending && (
                  <span className="subtext">
                    Você pode fechar esta janela e consultar o resultado depois.
                  </span>
                )}
              </p>
              <div className="recommendation-toolbar">
                <button
                  disabled={action.busy}
                  onClick={() => void action.run(reload)}
                >
                  Atualizar estado
                </button>
                <button
                  disabled={action.busy || pending}
                  onClick={() => {
                    setRequest(null);
                    setKey(newIdempotencyKey());
                  }}
                >
                  Nova solicitação
                </button>
              </div>
              <RecommendationResult
                key={request.id}
                request={request}
                zone={zone}
                busy={action.busy}
                decide={(decision) =>
                  void action.run(async () => {
                    const recommendation = request.recommendation;
                    if (!recommendation) return;
                    await api.request(
                      `/recommendations/${recommendation.id}/decision`,
                      z.object({ decision: z.enum(['ACCEPTED', 'REJECTED']) }),
                      'POST',
                      { decision, confirmed: decision === 'ACCEPTED' },
                    );
                    setRequest({
                      ...request,
                      recommendation: { ...recommendation, decision },
                    });
                    if (decision === 'ACCEPTED') saved();
                    await reload();
                  })
                }
              />
            </>
          ) : (
            <RecommendationForm
              values={values}
              busy={action.busy}
              change={(next) => {
                setValues(next);
                setKey(newIdempotencyKey());
              }}
              submit={() =>
                void action.run(async () => {
                  const payload = buildRecommendationRequest(
                    task.id,
                    key,
                    zone,
                    values,
                  );
                  const result = await api.request(
                    '/recommendation-requests',
                    recommendationRequestSchema,
                    'POST',
                    payload,
                  );
                  setRequest(result);
                  setHistory((items) =>
                    [
                      result,
                      ...items.filter((item) => item.id !== result.id),
                    ].slice(0, 20),
                  );
                })
              }
            />
          )}
        </>
      )}
    </Modal>
  );
}
