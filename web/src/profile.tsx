import { useState } from 'react';
import { parseHobbies, userSchema } from './api';
import type { Api, User } from './api';
import { ErrorNotice, useAction } from './ui';

export function Profile({
  api,
  user,
  onSaved,
}: {
  api: Api;
  user: User;
  onSaved: (user: User) => void;
}) {
  const [hobbies, setHobbies] = useState(user.hobbies.join('\n'));
  const [saved, setSaved] = useState(false);
  const action = useAction();
  return (
    <section>
      <div className="page-head">
        <div>
          <p className="eyebrow">Conta</p>
          <h1>Perfil</h1>
        </div>
      </div>
      <dl className="profile">
        <dt>Nome</dt>
        <dd>{user.name}</dd>
        <dt>Usuário</dt>
        <dd>{user.username ?? 'Acesso por token individual'}</dd>
        <dt>Fuso horário</dt>
        <dd>{user.timezone}</dd>
      </dl>
      <form
        className="profile-form"
        onSubmit={(event) => {
          event.preventDefault();
          setSaved(false);
          void action.run(async () => {
            const updated = await api.request(
              '/me/profile',
              userSchema,
              'PUT',
              {
                hobbies: parseHobbies(hobbies),
              },
            );
            setHobbies(updated.hobbies.join('\n'));
            onSaved(updated);
            setSaved(true);
          });
        }}
      >
        <label>
          Hobbies e atividades de que gosta (um por linha, até 10)
          <textarea
            rows={6}
            value={hobbies}
            onChange={(event) => {
              setHobbies(event.target.value);
              setSaved(false);
            }}
            disabled={action.busy}
          />
        </label>
        <p className="hint">
          Enviados ao modelo como critério para escolher entre horários válidos.
          Prazos, indisponibilidades e preferências continuam valendo primeiro.
        </p>
        <ErrorNotice message={action.error} />
        {saved && <p role="status">Perfil salvo.</p>}
        <button className="primary" disabled={action.busy}>
          {action.busy ? 'Salvando…' : 'Salvar perfil'}
        </button>
      </form>
    </section>
  );
}
