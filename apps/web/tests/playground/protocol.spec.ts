import { afterEach, assert, describe, expect, it, vi } from 'vitest'
import { callMcpTool, parseRpcResponse } from '../../lib/mcp-apps/protocol'
import { companyChoice } from '../../lib/mcp-apps/contracts'
import {
  createVisitorToken,
  isSameOriginRequest,
  visitorFromRequest,
  ownsSession,
  sessionProof,
  sessionCookieName,
  proxyProof,
  isPlaygroundProxyRequest,
} from '../../lib/playground/auth'

afterEach(() => vi.unstubAllGlobals())

describe('stateless MCP adapter', () => {
  it('reads JSON and SSE responses and propagates protocol errors', () => {
    expect(parseRpcResponse('data: {"jsonrpc":"2.0","id":1,"result":{"content":[]}}\n\n', 'text/event-stream')).toEqual(
      { content: [] },
    )
    expect(() => parseRpcResponse('{"error":{"message":"No such tool"}}', 'application/json')).toThrow('No such tool')
  })
  it('retries the original call with a fresh ID and the company selection', async () => {
    const inputRequired = {
      resultType: 'input_required',
      requestState: 'opaque',
      inputRequests: {
        company: {
          method: 'elicitation/create',
          params: {
            mode: 'form',
            message: 'Choose a company',
            requestedSchema: {
              type: 'object',
              properties: { companyName: { type: 'string', enum: ['BAC', 'BK'] } },
              required: ['companyName'],
            },
          },
        },
      },
    }
    const complete = { resultType: 'complete', content: [{ type: 'text', text: 'BAC' }] }
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(init.body as string)
      const result = request.params.inputResponses ? complete : inputRequired
      return Response.json({ jsonrpc: '2.0', id: request.id, result })
    })
    vi.stubGlobal('fetch', fetchMock)

    const name = 'get_company_info'
    const args = { query: 'Bank' }
    const first = await callMcpTool(name, args)
    assert(first.status === 'input_required')

    const inputResponses = { company: { action: 'accept' as const, content: { companyName: 'BAC' } } }
    const resumed = await callMcpTool(name, args, { requestState: first.pending.requestState, inputResponses })
    expect(resumed).toEqual({ status: 'completed', result: complete })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [initial, retry] = fetchMock.mock.calls.map(([, init]) => init)
    const routingHeaders = {
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call',
      'Mcp-Name': name,
    }
    expect(initial.headers).toMatchObject(routingHeaders)
    expect(retry.headers).toMatchObject(routingHeaders)

    const firstRequest = JSON.parse(initial.body as string)
    const retryRequest = JSON.parse(retry.body as string)
    expect(firstRequest).toMatchObject({
      id: expect.any(String),
      method: 'tools/call',
      params: {
        name,
        arguments: args,
        _meta: { 'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } } },
      },
    })
    expect(firstRequest.params).not.toHaveProperty('requestState')
    expect(firstRequest.params).not.toHaveProperty('inputResponses')
    expect(retryRequest.id).toEqual(expect.any(String))
    expect(retryRequest.id).not.toBe(firstRequest.id)
    expect(retryRequest).toEqual({
      ...firstRequest,
      id: retryRequest.id,
      params: { ...firstRequest.params, requestState: 'opaque', inputResponses },
    })
  })
  it('uses the server enum as the company selection value', () => {
    expect(
      companyChoice({
        method: 'elicitation/create',
        params: { message: 'Choose', requestedSchema: { properties: { companyName: { enum: ['BAC', 'BK'] } } } },
      }),
    ).toEqual({ field: 'companyName', options: ['BAC', 'BK'] })
  })
})

describe('visitor isolation', () => {
  it('accepts signed cookies and rejects tampered ones', () => {
    const token = createVisitorToken('visitor-one')
    expect(
      visitorFromRequest(new Request('http://localhost', { headers: { cookie: `sp500-playground=${token}` } })),
    ).toBe('visitor-one')
    expect(
      visitorFromRequest(new Request('http://localhost', { headers: { cookie: `sp500-playground=${token}changed` } })),
    ).toBeNull()
  })
  it('recognizes the Next proxy and rejects foreign browser origins', () => {
    const headers = {
      origin: 'http://localhost:3001',
      'x-forwarded-host': 'localhost:3001',
      'x-forwarded-proto': 'http',
    }
    expect(isSameOriginRequest(new Request('http://127.0.0.1:5000/eve/v1/session', { headers }))).toBe(true)
    expect(
      isSameOriginRequest(
        new Request('http://127.0.0.1:5000/eve/v1/session', {
          headers: { ...headers, origin: 'https://elsewhere.example' },
        }),
      ),
    ).toBe(false)
  })
  it('binds a session capability to its visitor and requires a signed proxy request', () => {
    const owner = createVisitorToken('owner')
    const sessionId = 'wrun_test'
    const capability = `${sessionCookieName(sessionId)}=${sessionProof('owner', sessionId)}`
    expect(
      ownsSession(
        new Request('http://localhost', { headers: { cookie: `sp500-playground=${owner}; ${capability}` } }),
        sessionId,
      ),
    ).toBe(true)
    expect(
      ownsSession(
        new Request('http://localhost', {
          headers: { cookie: `sp500-playground=${createVisitorToken('other')}; ${capability}` },
        }),
        sessionId,
      ),
    ).toBe(false)
    expect(
      isPlaygroundProxyRequest(
        new Request('http://localhost/eve/v1/session', {
          headers: { 'x-sp500-proxy': proxyProof('owner', '/eve/v1/session') },
        }),
        'owner',
      ),
    ).toBe(true)
    expect(isPlaygroundProxyRequest(new Request('http://localhost/eve/v1/session'), 'owner')).toBe(false)
  })
})
