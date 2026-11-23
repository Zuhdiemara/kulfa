// Document storage outside Cloudflare (assessment INF-1): the two R2 calls the app makes (put, get) on either a local
// directory (a mounted volume) or any S3-compatible object store (OCI Object Storage, Google Cloud Storage interop,
// MinIO, AWS S3) signed with AWS Signature V4. Keys are company-prefixed; objects are never public.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';

export interface Bucket {
  put(key: string, body: Uint8Array | ArrayBuffer, opts?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream | Uint8Array; arrayBuffer(): Promise<ArrayBuffer> } | null>;
}
const safeKey = (key: string) => { const k = normalize(key).replace(/^(\.\.(\/|\\|$))+/, ''); if (k.includes('..') || k.startsWith('/')) throw new Error('Invalid key'); return k; };

export class FsBucket implements Bucket {
  root: string;
  constructor(root: string) { this.root = root; }
  async put(key: string, body: Uint8Array | ArrayBuffer) { const p = join(this.root, safeKey(key)); await mkdir(dirname(p), { recursive: true }); await writeFile(p, body instanceof Uint8Array ? body : new Uint8Array(body)); return {}; }
  async get(key: string) {
    try { const b = new Uint8Array(await readFile(join(this.root, safeKey(key)))); return { body: b, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }; }
    catch { return null; }
  }
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (b: Uint8Array | string) => hex(await crypto.subtle.digest('SHA-256', (typeof b === 'string' ? enc.encode(b) : b) as BufferSource));
const hmac = async (key: ArrayBuffer | Uint8Array, msg: string) => crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(msg));

/** S3-compatible bucket, path-style URLs (endpoint/bucket/key). */
export class S3Bucket implements Bucket {
  o: { endpoint: string; bucket: string; region: string; accessKey: string; secretKey: string; fetch?: typeof fetch };
  constructor(o: S3Bucket['o']) { this.o = o; }
  private async signed(method: 'GET' | 'PUT', key: string, body?: Uint8Array, contentType?: string) {
    const url = new URL(`${this.o.endpoint.replace(/\/$/, '')}/${this.o.bucket}/${safeKey(key).split('/').map(encodeURIComponent).join('/')}`);
    const now = new Date(), amz = now.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = amz.slice(0, 8);
    const payload = body ? await sha(body) : await sha('');
    const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': payload, 'x-amz-date': amz, ...(contentType ? { 'content-type': contentType } : {}) };
    const names = Object.keys(headers).sort();
    const canonical = [method, url.pathname, '', ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), payload].join('\n');
    const scope = `${day}/${this.o.region}/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amz, scope, await sha(canonical)].join('\n');
    let k: ArrayBuffer = await hmac(enc.encode(`AWS4${this.o.secretKey}`), day);
    for (const part of [this.o.region, 's3', 'aws4_request']) k = await hmac(k, part);
    const sig = hex(await hmac(k, toSign));
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.o.accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}`;
    delete headers.host;
    return (this.o.fetch || fetch)(url, { method, headers, body: body as BodyInit | undefined });
  }
  async put(key: string, body: Uint8Array | ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }) {
    const res = await this.signed('PUT', key, body instanceof Uint8Array ? body : new Uint8Array(body), opts?.httpMetadata?.contentType || 'application/octet-stream');
    if (!res.ok) throw new Error(`Object store PUT ${res.status}`);
    return {};
  }
  async get(key: string) {
    const res = await this.signed('GET', key);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Object store GET ${res.status}`);
    const b = new Uint8Array(await res.arrayBuffer());
    return { body: b, arrayBuffer: async () => b.buffer as ArrayBuffer };
  }
}
