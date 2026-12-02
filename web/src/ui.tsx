import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { errorText } from './api';

export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="dialog-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="quiet"
          aria-label="Fechar janela"
          onClick={close}
        >
          ✕
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function ErrorNotice({ message }: { message: string }) {
  return message ? (
    <p className="error" role="alert">
      {message}
    </p>
  ) : null;
}
/** Marcador de carregamento: linhas com brilho no lugar do conteúdo que vai chegar. */
export function Skeleton({ label, rows }: { label: string; rows: number }) {
  return (
    <div className="skeleton" role="status">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="skeleton-row" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}
/**
 * Quantas linhas de tabela cabem na área medida. A lista usa esse número como tamanho
 * de página, de modo que a tela não precise rolar.
 */
export function useFitRows(rowHeight: number, headHeight: number) {
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [rows, setRows] = useState(0);
  useEffect(() => {
    if (!area) return;
    const target = area;
    function measure() {
      const free = target.clientHeight - headHeight - 2;
      setRows(Math.max(3, Math.floor(free / rowHeight)));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, [area, rowHeight, headHeight]);
  return { area: setArea, rows };
}
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export function Confirm({
  title,
  description,
  close,
  action,
}: {
  title: string;
  description: string;
  close: () => void;
  action: () => Promise<void>;
}) {
  const state = useAction();
  return (
    <Modal
      title={title}
      close={() => {
        if (!state.busy) close();
      }}
    >
      <p>{description}</p>
      <ErrorNotice message={state.error} />
      <footer>
        <button disabled={state.busy} onClick={close}>
          Cancelar
        </button>
        <button
          className="danger"
          disabled={state.busy}
          onClick={() =>
            void state.run(async () => {
              await action();
              close();
            })
          }
        >
          {state.busy ? 'Excluindo…' : 'Confirmar exclusão'}
        </button>
      </footer>
    </Modal>
  );
}
export const statuses = {
  PENDING: 'Pendente',
  IN_PROGRESS: 'Em andamento',
  COMPLETED: 'Concluída',
  CANCELLED: 'Cancelada',
};
export const priorities = { LOW: 'Baixa', MEDIUM: 'Média', HIGH: 'Alta' };
export const preferenceTypes = {
  PREFERRED_WINDOW: 'Horário preferido',
  AVOID_WINDOW: 'Horário a evitar',
  MINIMUM_GAP: 'Intervalo mínimo',
  PRIORITY_CATEGORY: 'Categoria prioritária',
  KEEP_ORIGINAL_TIME: 'Manter horário original',
  ADDITIONAL_CONSTRAINT: 'Restrição adicional',
};
export function Options({ values }: { values: Record<string, string> }) {
  return Object.entries(values).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
}
