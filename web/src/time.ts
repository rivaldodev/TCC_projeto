import { Temporal } from '@js-temporal/polyfill';
export function localInput(instant: string | null, zone: string) {
  return instant
    ? Temporal.Instant.from(instant)
        .toZonedDateTimeISO(zone)
        .toPlainDateTime()
        .toString({ smallestUnit: 'minute' })
    : '';
}
export function toInstant(
  value: string,
  zone: string,
  original: string | null = null,
) {
  if (!value) return null;
  if (original && localInput(original, zone) === value) return original;
  try {
    return Temporal.PlainDateTime.from(value)
      .toZonedDateTime(zone, { disambiguation: 'reject' })
      .toInstant()
      .toString({ smallestUnit: 'millisecond' });
  } catch {
    throw new Error(
      'Horário inválido ou ambíguo no seu fuso. Escolha outro horário.',
    );
  }
}
export function dayBoundary(value: string, zone: string, next = false) {
  const day = Temporal.PlainDate.from(value);
  return (next ? day.add({ days: 1 }) : day)
    .toZonedDateTime(zone)
    .toInstant()
    .toString({ smallestUnit: 'millisecond' });
}
export function showTime(value: string | null, zone: string) {
  return value
    ? new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: zone,
      }).format(new Date(value))
    : 'Não definido';
}
/** Data e hora sem o ano, para espaços estreitos como os cards do quadro. */
export function showShortTime(value: string | null, zone: string) {
  return value
    ? new Intl.DateTimeFormat('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: zone,
      }).format(new Date(value))
    : 'Sem horário';
}
export function minuteTime(value: number) {
  return `${Math.floor(value / 60)
    .toString()
    .padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`;
}
export function timeMinute(value: string) {
  const [hour, minute] = value.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}
