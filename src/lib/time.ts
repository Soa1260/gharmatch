/**
 * Everyone using Gharmatch is in India, but the server runs on UTC. Times people type and dates they read must
 * both be India time, or they drift by five and a half hours.
 */
export const IST = "Asia/Kolkata";
const IST_OFFSET_MS = 5.5 * 3_600_000;

/** What a `datetime-local` input sends: a date and time with no zone. */
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;

/** Reads a time typed with no zone as India time. Anything else (a Date, a time that names its zone) is left alone. */
export const fromIndiaTime = (value: unknown) => (typeof value === "string" && LOCAL.test(value) ? new Date(`${value}+05:30`) : value);

/** "2026-12-01 14:05" in India time. */
export const indiaStamp = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");

/** Today's date in India as YYYY-MM-DD. */
export const todayInIndia = (now: Date = new Date()) => indiaStamp(now).slice(0, 10);

/** The moment today began in India. */
export const startOfIndiaDay = (now: Date = new Date()) => new Date(`${todayInIndia(now)}T00:00:00+05:30`);
