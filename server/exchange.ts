// The only code that knows the App's client secret. It exchanges the code of a sign-in for a token, and ends a token.
// It keeps nothing, writes no log, and talks to two addresses at GitHub. Nothing else moves in here (decision 6).

export interface Settings {
  /** Missing or empty: the App is not set up. */
  clientId?: string | undefined; clientSecret?: string | undefined; slug?: string | undefined;
  fetch: typeof globalThis.fetch;
}

const METHODS: Record<string, string> = { '/api/app': 'GET', '/api/token': 'POST', '/api/end': 'POST' };
const LARGEST = 4096;
const HEADERS = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'",
};

const answer = (status: number, body: object, more = {}) => Response.json(body, { status, headers: { ...HEADERS, ...more } });
/** One word, and never a text of GitHub or of an error: it could quote the request. Never status 502 or 504: Cloudflare replaces their body. */
const refuse = (status: number, error: string, more = {}) => answer(status, { error }, more);
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The text of a request, or null when it is too long. What Content-Length claims does not count. */
async function textOf(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let [text, size] = ['', 0];
  for (let part; reader && (part = await reader.read()).value;) {
    size += part.value.byteLength;
    if (size > LARGEST) { reader.cancel().catch(() => {}); return null; }
    text += decoder.decode(part.value, { stream: true });
  }
  return text;
}

/** The fields of a request, or null unless they are exactly these and each has its form. */
function fieldsOf(text: string, forms: Record<string, RegExp>): Record<string, string> | null {
  let body: unknown;
  try { body = JSON.parse(text); } catch { return null; }
  if (!isObject(body) || Object.keys(body).length !== Object.keys(forms).length) return null;
  for (const [name, form] of Object.entries(forms)) {
    const value = Object.hasOwn(body, name) ? body[name] : undefined;
    if (typeof value !== 'string' || !form.test(value)) return null;
  }
  return body as Record<string, string>;
}

export function createExchange({ clientId, clientSecret, slug, fetch }: Settings): (request: Request) => Promise<Response> {
  /** Null when no answer came. The error is dropped here, because it can quote the secret. */
  const ask = async (url: string, init: RequestInit): Promise<Response | null> => {
    // GitHub refuses requests without a User-Agent, and Cloudflare adds none.
    try { return await fetch(url, { ...init, headers: { ...init.headers, 'User-Agent': 'ReleaseShip' }, redirect: 'error', signal: AbortSignal.timeout(20_000) }); } catch { return null; }
  };

  async function end(token: string): Promise<boolean> {
    const found = await ask(`https://api.github.com/applications/${encodeURIComponent(clientId!)}/token`, {
      method: 'DELETE', body: JSON.stringify({ access_token: token }),
      headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2026-03-10' },
    });
    return found?.status === 204;
  }

  async function exchange(code: string, verifier: string, origin: string): Promise<Response> {
    const found = await ask('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json' },
      body: new URLSearchParams({ client_id: clientId!, client_secret: clientSecret!, code, redirect_uri: `${origin}/`, code_verifier: verifier }),
    });
    const body: unknown = await found?.json().catch(() => null);
    // A refusal can have status 200 too, so only a token counts. The refresh token beside it is not even looked at.
    const { access_token: token, expires_in: seconds, error } = isObject(body) ? body : {};
    if (typeof token === 'string') {
      if (token.startsWith('ghu_') && typeof seconds === 'number' && seconds > 0) return answer(200, { token, seconds });
      await end(token); // it would never end by itself
      return refuse(503, 'failed');
    }
    if (error === 'incorrect_client_credentials' || found?.status === 404) return refuse(503, 'app');
    return refuse(503, found?.status === 403 || found?.status === 429 ? 'busy' : 'failed');
  }

  return async (request) => {
    const { origin, pathname } = new URL(request.url);
    const method = Object.hasOwn(METHODS, pathname) ? METHODS[pathname]! : null;
    if (!method) return refuse(404, 'not-found');
    if (request.method !== method) return refuse(405, 'not-allowed', { Allow: method });
    const ready = Boolean(clientId && clientSecret && slug);
    if (pathname === '/api/app') return ready ? answer(200, { clientId, slug }) : refuse(503, 'not-set-up');

    // Only our own page may ask. Another website cannot change these two headers.
    if ((request.headers.get('Sec-Fetch-Site') ?? 'same-origin') !== 'same-origin' || request.headers.get('Origin') !== origin) return refuse(403, 'wrong-origin');
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get('Content-Type') ?? '')) return refuse(415, 'not-json');
    const text = await textOf(request).catch(() => '');
    if (text === null) return refuse(413, 'too-big');
    const fields = fieldsOf(text, pathname === '/api/token' ? { code: /^\S{1,500}$/, verifier: /^[A-Za-z0-9._~-]{43,128}$/ } : { token: /^ghu_\S+$/ });
    if (!fields) return refuse(400, 'bad-request');
    if (!ready) return refuse(503, 'not-set-up');
    return pathname === '/api/token' ? exchange(fields.code!, fields.verifier!, origin) : answer(200, { ended: await end(fields.token!) });
  };
}
