// Limites de dia no fuso do restaurante (America/Fortaleza), independente
// do fuso do navegador de quem abre o painel. Fase 1 — 26/12/2026.
export const RESTAURANT_TIME_ZONE = "America/Fortaleza";

function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Início e fim (ISO UTC) do dia civil de `date` no fuso informado. */
export function getDayRangeInTimeZone(
  date: Date,
  timeZone: string = RESTAURANT_TIME_ZONE,
): { start: string; end: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const midnightUtcGuess = Date.UTC(get("year"), get("month") - 1, get("day"));
  const offset = timeZoneOffsetMs(new Date(midnightUtcGuess), timeZone);
  const startMs = midnightUtcGuess - offset;
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + 24 * 60 * 60 * 1000 - 1).toISOString(),
  };
}
