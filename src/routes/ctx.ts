// The request context every route module receives: resolved tenant data, the signed-in user and response helpers.
import type { Data, Location, User } from '../types.ts';
import type { Env } from '../shared.ts';

export interface Ctx {
  req: Request; env: Env; url: URL; p: string; M: string;
  d: Data & { alerts: any[] }; user: User; db: D1Database; S: string; at: string;
  ok: (b: unknown) => Response; bad: (msg: string, status?: number) => Response;
  loc: (id: string | null) => Location | undefined; name: (id: string) => string;
  headers: Record<string, string>; waitUntil: (p: Promise<unknown>) => void;
}
export type Route = (c: Ctx) => Promise<Response | null>;
