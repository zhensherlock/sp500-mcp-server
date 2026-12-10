import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { verifyWebhook, type DeliveryJob } from '@upstash/mcp-toolkit/events'
import { Client as QStashClient } from '@upstash/qstash'
import { createMcpHandler, withMcpAuth } from 'mcp-handler'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

// Exercise the real Redis adapter without reading or writing application subscriptions.
vi.mock('@upstash/mcp-toolkit/upstash', async importOriginal => {
  const toolkit = await importOriginal<typeof import('@upstash/mcp-toolkit/upstash')>()
  return {
    ...toolkit,
    RedisSubscriptionStore: class extends toolkit.RedisSubscriptionStore {
      constructor() {
        super({ prefix: `sp500:test:events:${randomUUID()}:` })
      }
    },
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('advertises company_info.changed through both discover and initialize', async () => {
  const clientInfo = { name: 'events-test', version: '1' }
  const legacyClient = new Client(clientInfo, { versionNegotiation: { mode: 'legacy' } })
  try {
    await legacyClient.connect(new StreamableHTTPClientTransport(new URL('http://localhost:3000/mcp')))
    const initialize = { method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo } }
    for (const [client, request] of [
      [global.client, { method: 'server/discover' }],
      [legacyClient, initialize],
    ] as const) {
      // The SDK's getServerCapabilities() drops the ChatGPT-specific top-level events field.
      const { capabilities } = await client.request(request, z.object({ capabilities: z.looseObject({}) }))
      expect(capabilities).toMatchObject({
        events: {},
        extensions: { 'io.modelcontextprotocol/events': {} },
      })
      const catalog = await client.request(
        { method: 'events/list', params: {} },
        z.object({ events: z.array(z.object({ name: z.string() })), nextCursor: z.string().optional() }),
      )
      expect(catalog.events).toContainEqual({ name: 'company_info.changed' })
      expect(catalog.nextCursor).toBeUndefined()
    }
  } finally {
    await legacyClient.close()
  }
})

const deliveryOverrides = [undefined, 'https://override.example.test/api/events']

it.each(deliveryOverrides)(
  'delivers signed changes through QStash with URL override %s',
  async override => {
    if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
      process.loadEnvFile(new URL('../../.env', import.meta.url))
    }
    const deliveryUrl = override ?? 'https://production.example.test/api/events'
    const callbackUrl = 'https://subscriber.example.test/events'
    const signingKey = randomBytes(32).toString('hex')
    const callbackSecret = 'whsec_' + randomBytes(32).toString('base64')
    vi.stubEnv('MCP_EVENTS_TOKEN', 'test')
    vi.stubEnv('MCP_EVENTS_SECRET_KEY', randomBytes(32).toString('base64'))
    vi.stubEnv('MCP_EVENTS_DELIVERY_URL', override)
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'production.example.test')
    vi.stubEnv('QSTASH_CURRENT_SIGNING_KEY', signingKey)
    vi.stubEnv('QSTASH_NEXT_SIGNING_KEY', signingKey)
    vi.stubEnv('QSTASH_URL', override ? 'https://qstash.example.test' : undefined)
    vi.stubEnv('QSTASH_TOKEN', 'test')
    vi.resetModules()
    const { emitCompanyInfoChanged, registerEvents, verifyEventToken } = await import('../../app/mcp/events')
    const { POST: deliver } = await import('../../app/api/events/route')
    const mcpHandler = withMcpAuth(createMcpHandler(registerEvents), verifyEventToken)

    async function sendMcpRequest(method: string, params: Record<string, unknown>, authenticated = true) {
      const request = new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': method,
          ...(params.name ? { 'mcp-name': String(params.name) } : {}),
        },
        body: JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method,
          params: {
            ...params,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      })
      if (authenticated) {
        request.headers.set('authorization', 'Bearer test')
      }
      return (await mcpHandler(request)).json()
    }

    function signedRequest(url: string, body = '') {
      const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url')
      const claims = { iss: 'Upstash', sub: url, body: createHash('sha256').update(body).digest('base64url') }
      const jwt = header + '.' + Buffer.from(JSON.stringify(claims)).toString('base64url')
      const signature = jwt + '.' + createHmac('sha256', signingKey).update(jwt).digest('base64url')
      return new Request(url, { method: 'POST', headers: { 'Upstash-Signature': signature }, body })
    }

    const batch = vi.spyOn(QStashClient.prototype, 'batchJSON').mockResolvedValue([])
    const received: DeliveryJob['envelope'][] = []
    let acceptChallenge = false
    let failDelivery = true
    const realFetch = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (url !== callbackUrl) {
        return realFetch(url, init)
      }
      const body = String(init?.body)
      const headers = new Headers(init?.headers)
      expect(await verifyWebhook(callbackSecret, headers, body)).toBe(true)
      const message = JSON.parse(body)
      if (message.challenge) {
        return Response.json({ challenge: acceptChallenge ? message.challenge : '' })
      }
      expect(headers.get('webhook-id')).toBe(message.eventId)
      if (failDelivery) {
        return new Response(null, { status: 503 })
      }
      received.push(message)
      return new Response(null, { status: 204 })
    })

    const delivery = { mode: 'webhook', url: callbackUrl }
    const selection = { name: 'company_info.changed', arguments: { symbol: 'AAPL' }, delivery }
    const subscribe = { ...selection, delivery: { ...delivery, secret: callbackSecret } }
    const data = { symbol: 'AAPL', changes: [{ field: 'city' as const, oldValue: 'Cupertino', newValue: 'San Jose' }] }
    try {
      expect((await sendMcpRequest('events/subscribe', subscribe, false)).error).toBeDefined()
      expect((await sendMcpRequest('events/subscribe', subscribe)).error).toBeDefined()
      await emitCompanyInfoChanged(data)
      expect(batch).not.toHaveBeenCalled()
      acceptChallenge = true
      expect((await sendMcpRequest('events/subscribe', subscribe)).result.id).toMatch(/^sub_/)
      const { eventId } = await emitCompanyInfoChanged(data)
      const [job] = batch.mock.lastCall![0]
      expect(job.url).toBe(deliveryUrl)
      const body = JSON.stringify(job.body)
      expect((await deliver(new Request(deliveryUrl, { method: 'POST', body }))).ok).toBe(false)
      expect((await deliver(signedRequest(deliveryUrl, body))).status).toBe(500)
      failDelivery = false
      expect((await deliver(signedRequest(deliveryUrl, body))).ok).toBe(true)
      expect(received).toMatchObject([{ name: 'company_info.changed', eventId, data }])
      expect((await sendMcpRequest('events/unsubscribe', selection)).result).toBeDefined()
      expect((await deliver(signedRequest(deliveryUrl, body))).ok).toBe(true)
      expect(received).toHaveLength(1)
      await emitCompanyInfoChanged(data)
      expect(batch).toHaveBeenCalledTimes(1)
    } finally {
      await sendMcpRequest('events/unsubscribe', selection)
    }
  },
  30_000,
)
