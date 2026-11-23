import { useState } from 'react';
import { authenticate, parseHobbies } from './api';
import type { SessionGrant } from './api';
import { ErrorNotice, useAction } from './ui';

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Login({
  notice,
  onSession,
}: {
  notice: string;
  onSession: (grant: SessionGrant) => Promise<void>;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState(localZone);
  const [hobbies, setHobbies] = useState('');
  const [mismatch, setMismatch] = useState('');
  const action = useAction();
  const registering = mode === 'register';

  function submit() {
    if (registering && password !== confirmation) {
      setMismatch('As senhas não coincidem.');
      return;
    }
    setMismatch('');
    void action.run(async () => {
      const grant = registering
        ? await authenticate('/auth/register', {
            username,
            password,
            name,
            timezone,
            hobbies: parseHobbies(hobbies),
          })
        : await authenticate('/auth/login', { username, password });
      await onSession(grant);
      setPassword('');
      setConfirmation('');
    });
  }

  return (
    <main className="login">
      <p className="eyebrow">Gerenciamento pessoal</p>
      <h1>{registering ? 'Criar conta' : 'Acessar tarefas'}</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {registering && (
          <label>
            Nome
            <input
              required
              maxLength={100}
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={action.busy}
            />
          </label>
        )}
        <label>
          Usuário
          <input
            required
            minLength={3}
            maxLength={40}
            pattern="[A-Za-z0-9._\-]{3,40}"
            title="De 3 a 40 letras, números, ponto, hífen ou sublinhado."
            autoComplete="username"
            autoCapitalize="none"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            disabled={action.busy}
          />
        </label>
        <label>
          Senha
          <input
            type="password"
            required
            minLength={registering ? 8 : 1}
            maxLength={200}
            autoComplete={registering ? 'new-password' : 'current-password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={action.busy}
          />
        </label>
        {registering && (
          <>
            <label>
              Confirmar senha
              <input
                type="password"
                required
                minLength={8}
                maxLength={200}
                autoComplete="new-password"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                disabled={action.busy}
              />
            </label>
            <label>
              Fuso horário
              <input
                required
                maxLength={100}
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
                disabled={action.busy}
              />
            </label>
            <label>
              Hobbies e atividades de que gosta (um por linha, até 10)
              <textarea
                rows={4}
                value={hobbies}
                onChange={(event) => setHobbies(event.target.value)}
                disabled={action.busy}
              />
            </label>
            <p className="hint">
              Os hobbies ajudam a escolher entre horários possíveis. Eles nunca
              passam por cima de prazos ou restrições.
            </p>
          </>
        )}
        <ErrorNotice message={mismatch || action.error || notice} />
        <button className="primary" disabled={action.busy}>
          {action.busy
            ? 'Verificando…'
            : registering
              ? 'Criar conta'
              : 'Entrar'}
        </button>
      </form>
      <button
        type="button"
        onClick={() => {
          setMode(registering ? 'login' : 'register');
          setMismatch('');
        }}
        disabled={action.busy}
      >
        {registering ? 'Já tenho conta' : 'Criar uma conta'}
      </button>
    </main>
  );
}
