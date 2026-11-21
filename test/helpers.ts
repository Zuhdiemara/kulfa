import { seed } from '../src/seed.ts';
import type { Data, User } from '../src/types.ts';
export const TODAY = '2026-11-22';
let cached: Data | null = null;
export const data = (): Data => { cached ||= seed(TODAY); return structuredClone(cached); };
export const user = (d: Data, id: string): User => d.users.find((u) => u.id === id)!;
export const near = (a: number, b: number, tol = 0.02) => Math.abs(a - b) <= tol;
