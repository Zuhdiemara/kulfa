export const addDays = (d: string, n: number) => new Date(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
export const weekday = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).getUTCDay(); // 0 Sunday … 6 Saturday
export const at = (d: string, hhmm: string) => `${d}T${hhmm}:00`;
export const hoursBetween = (a: string, b: string) => (Date.parse(b + (b.length <= 19 ? 'Z' : '')) - Date.parse(a + (a.length <= 19 ? 'Z' : ''))) / 3_600_000;
export const nowLocal = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 19); // KSA time, no zone suffix
