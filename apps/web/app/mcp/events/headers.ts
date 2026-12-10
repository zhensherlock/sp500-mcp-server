// The SDK checks Mcp-Name for core methods. Events adds the same check for webhook subscriptions.
export async function validateEventNameHeader(request: Request): Promise<Response | undefined> {
  const method = request.headers.get('mcp-method')
  if (method !== 'events/subscribe' && method !== 'events/unsubscribe') {
    return
  }

  const message = await request
    .clone()
    .json()
    .catch(() => null)
  if (message?.method !== method || typeof message.params?.name !== 'string') {
    return
  }
  if (request.headers.get('mcp-name') === message.params.name) {
    return
  }

  return Response.json(
    {
      jsonrpc: '2.0',
      id: message.id ?? null,
      error: { code: -32020, message: 'Mcp-Name must match params.name' },
    },
    { status: 400 },
  )
}
