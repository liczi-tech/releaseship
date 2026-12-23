// Cloudflare Pages calls this for /api/*. Everything it does is in server/exchange.ts.
import { createExchange } from '../../server/exchange.ts';

export const onRequest = ({ request, env }: { request: Request; env: Record<string, string | undefined> }): Promise<Response> =>
  createExchange({ clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET, slug: env.GITHUB_APP_SLUG, fetch })(request);
