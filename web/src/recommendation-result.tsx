import { useState } from 'react';
import type { RecommendationRequest } from './recommendation-api';
import { recommendationFailure } from './recommendation-api';
import { showTime } from './time';
import { priorities } from './ui';

export function RecommendationResult({
  request,
  zone,
  busy,
  decide,
}: {
  request: RecommendationRequest;
  zone: string;
  busy: boolean;
  decide: (decision: 'ACCEPTED' | 'REJECTED') => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const recommendation = request.recommendation;
  if (request.status === 'FAILED')
    return (
      <p className="error" role="alert">
        {recommendationFailure(request.errorCode)}
      </p>
    );
  if (!recommendation) return null;
  return (
    <section className="recommendation-result" aria-label="Recomendação">
      <h4>Situação identificada</h4>
      <p className="preserve">{recommendation.summary}</p>
      <h4>Justificativa</h4>
      <p className="preserve">{recommendation.justification}</p>
      <h4>Alterações propostas</h4>
      {recommendation.actions.length === 0 ? (
        <p>
          Nenhuma alteração proposta. Não foi encontrada uma alternativa
          adequada com os dados disponíveis.
        </p>
      ) : (
        <ol className="recommendation-actions">
          {recommendation.actions.map((item) => {
            const end = (start: string) =>
              new Date(
                Date.parse(start) + item.durationMinutes * 60000,
              ).toISOString();
            return (
              <li key={item.taskId}>
                <strong>{item.title}</strong>
                <dl>
                  <dt>Ação</dt>
                  <dd>Reagendar</dd>
                  <dt>De</dt>
                  <dd>
                    {item.from
                      ? `${showTime(item.from, zone)} — ${showTime(end(item.from), zone)}`
                      : 'Sem agendamento'}
                  </dd>
                  <dt>Para</dt>
                  <dd>
                    {showTime(item.to, zone)} — {showTime(end(item.to), zone)}
                  </dd>
                  <dt>Prioridade</dt>
                  <dd>{priorities[item.priority]}</dd>
                  <dt>Duração</dt>
                  <dd>{item.durationMinutes} minutos</dd>
                  <dt>Prazo</dt>
                  <dd>{showTime(item.deadline, zone)}</dd>
                  <dt>Motivo</dt>
                  <dd className="preserve">{item.reason}</dd>
                </dl>
              </li>
            );
          })}
        </ol>
      )}
      {recommendation.decision ? (
        <p className="notice" role="status">
          {recommendation.decision === 'ACCEPTED'
            ? 'Recomendação aceita. As alterações foram aplicadas.'
            : 'Recomendação rejeitada. Nenhuma tarefa foi alterada.'}
        </p>
      ) : (
        <>
          {recommendation.actions.length > 0 && (
            <>
              <p className="hint">
                Ao aplicar, a agenda e as preferências serão verificadas
                novamente. Se houver conflito ou uma tarefa tiver mudado,
                nenhuma das alterações será aplicada.
              </p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                Confirmo a aplicação de todas as alterações apresentadas.
              </label>
            </>
          )}
          <footer>
            <button disabled={busy} onClick={() => decide('REJECTED')}>
              Rejeitar recomendação
            </button>
            {recommendation.actions.length > 0 && (
              <button
                className="primary"
                disabled={busy || !confirmed}
                onClick={() => {
                  if (confirmed) decide('ACCEPTED');
                }}
              >
                {busy ? 'Registrando…' : 'Confirmar e aplicar'}
              </button>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
