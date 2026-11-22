/** Exact persistence boundaries for SAR. Totals use halalas; rates/unit costs use micro-riyals. */
export const halalas = (sar: number | null | undefined): number | null => sar == null || !Number.isFinite(sar) ? null : Math.round(sar * 100);
export const fromHalalas = (value: number | null | undefined): number | null => value == null ? null : value / 100;
export const micros = (sar: number | null | undefined): number | null => sar == null || !Number.isFinite(sar) ? null : Math.round(sar * 1_000_000);
export const fromMicros = (value: number | null | undefined): number | null => value == null ? null : value / 1_000_000;
export const roundMoney = (sar: number): number => fromHalalas(halalas(sar))!;
