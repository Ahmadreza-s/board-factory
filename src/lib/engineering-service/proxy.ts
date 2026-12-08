export async function handleEngineering(
  request: Request,
  env: Record<string, string | undefined>,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/engineering/')) return null;
  if (!['GET', 'HEAD', 'POST'].includes(request.method))
    return Response.json({ detail: 'Method not supported' }, { status: 405 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin)
    return Response.json({ detail: 'Use the same local workbench origin' }, { status: 403 });
  const backend = new URL(env.BOARD_FACTORY_ENGINEERING_URL || 'http://127.0.0.1:8765');
  if (
    backend.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(backend.hostname) ||
    backend.username ||
    backend.password ||
    backend.pathname !== '/'
  )
    return Response.json(
      { detail: 'Engineering service must use a loopback HTTP address' },
      { status: 503 },
    );
  const headers = new Headers();
  for (const name of ['content-type', 'idempotency-key']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  try {
    const target = new URL(
      backend.origin + url.pathname.slice('/api/engineering'.length) + url.search,
    );
    const init: RequestInit & { duplex?: 'half' } = {
      method: request.method,
      headers,
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
    };
    if (request.method === 'POST') {
      init.body = request.body;
      init.duplex = 'half';
    }
    const response = await fetch(target, init);
    const outgoing = new Headers({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    for (const name of ['content-type', 'content-disposition', 'etag']) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    return new Response(response.body, { status: response.status, headers: outgoing });
  } catch {
    return Response.json(
      {
        detail: 'Local engineering service is unavailable. Start it with npm run engineering:dev.',
      },
      { status: 503 },
    );
  }
}
