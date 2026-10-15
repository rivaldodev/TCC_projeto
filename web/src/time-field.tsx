export function TimeField({
  label,
  value,
  onChange,
  allowEndOfDay = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  allowEndOfDay?: boolean;
}) {
  const [hour = '00', minute = '00'] = value.split(':');
  const endOfDay = hour === '24';
  return (
    <fieldset className="time-field">
      <legend>{label}</legend>
      <div className="clock-parts">
        <select
          aria-label={`${label}: horas`}
          value={hour}
          onChange={(event) => {
            const next = event.target.value;
            onChange(`${next}:${next === '24' ? '00' : minute}`);
          }}
        >
          {Array.from({ length: allowEndOfDay ? 25 : 24 }, (_, index) => {
            const text = String(index).padStart(2, '0');
            return (
              <option key={text} value={text}>
                {text}
              </option>
            );
          })}
        </select>
        <span aria-hidden="true">:</span>
        <select
          aria-label={`${label}: minutos`}
          value={endOfDay ? '00' : minute}
          disabled={endOfDay}
          onChange={(event) => onChange(`${hour}:${event.target.value}`)}
        >
          {Array.from({ length: 60 }, (_, index) => {
            const text = String(index).padStart(2, '0');
            return (
              <option key={text} value={text}>
                {text}
              </option>
            );
          })}
        </select>
      </div>
    </fieldset>
  );
}
