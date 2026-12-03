import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import type { WorkflowToolContext } from 'eve/tools'
import { expect, it, onTestFinished, vi } from 'vitest'
import { runA2ATool, toModelOutput } from '../../agent/lib/a2a-tool'
import type { A2AToolConfig } from '../../lib/playground/a2a-agents'

// Exercise the real workflow loop and SDK over HTTP. Only Eve's durable hooks run in memory.
const hooks = new Map<string, PassThrough>()
vi.mock('eve/workflow', () => ({
  createHook: () => {
    const token = crypto.randomUUID()
    const stream = new PassThrough({ objectMode: true })
    hooks.set(token, stream)
    return {
      token,
      getConflict: async () => undefined,
      [Symbol.asyncIterator]: () => stream[Symbol.asyncIterator](),
      dispose() {
        hooks.delete(token)
        stream.destroy()
      },
    }
  },
}))
vi.mock('eve/workflow/api', () => ({
  resumeHook: async (token: string, event: unknown) => hooks.get(token)!.write(event),
}))

async function startAgent(name: string, ...questions: string[]) {
  const messages: { parts: { text: string }[]; taskId?: string; contextId?: string }[] = []
  const server = createServer(async (req, res) => {
    if (req.url === '/.well-known/agent-card.json') {
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          name,
          capabilities: { streaming: true },
          supportedInterfaces: [{ protocolVersion: '1.0', protocolBinding: 'JSONRPC', url: origin + '/rpc' }],
        }),
      )
      return
    }
    if (req.method !== 'POST' || req.url !== '/rpc') {
      res.writeHead(404).end()
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const { id, params } = JSON.parse(body)
    messages.push(params.message)
    res.setHeader('Content-Type', 'text/event-stream')
    const emit = (result: unknown) => res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`)
    // Deliberately reuse the same IDs on both agents so IDs alone cannot route a reply.
    const ids = { taskId: 'task-1', contextId: 'context-1' }
    const status = (state: string, text: string) =>
      emit({
        statusUpdate: { ...ids, status: { state, message: { parts: [{ text }] } } },
      })
    status('TASK_STATE_WORKING', name + ' working')
    const question = questions[messages.length - 1]
    if (question === undefined) {
      emit({ artifactUpdate: { ...ids, artifact: { artifactId: 'result', parts: [{ data: { name } }] } } })
      status('TASK_STATE_COMPLETED', '')
    } else {
      status('TASK_STATE_INPUT_REQUIRED', question)
    }
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  onTestFinished(() => new Promise<void>(resolve => server.close(() => resolve())))
  return { origin, messages }
}

it('keeps simultaneous tool calls, progress and follow-up answers on their original agents', async () => {
  const question = 'Which company?\nSend a name or ticker.'
  const first = await startAgent('First', question)
  const second = await startAgent('Second', ' \n ')

  async function invoke(agent: A2AToolConfig, otherOrigin: string, expectedPrompt: string) {
    const ask = vi.fn(async () => {
      // A config change while waiting must only affect future tool calls.
      agent.url = otherOrigin
      return { status: 'answered', text: agent.name + ' answer' }
    })
    const ctx = { callId: crypto.randomUUID(), abortSignal: new AbortController().signal, ask }
    const run = runA2ATool(agent, agent.name + ' request', ctx as unknown as WorkflowToolContext)
    let next = await run.next()
    const progress: string[][] = []
    while (!next.done) {
      progress.push(next.value.progress)
      next = await run.next()
    }
    expect(ask).toHaveBeenCalledWith({ prompt: expectedPrompt, allowFreeform: true })
    expect(progress).toEqual([[agent.name + ' working'], [agent.name + ' working', agent.name + ' working']])
    expect(next.value).toMatchObject({
      kind: 'result',
      state: 'TASK_STATE_COMPLETED',
      progress: progress.at(-1),
      artifacts: [{ artifactId: 'result', parts: [{ data: { name: agent.name } }] }],
    })
    expect(toModelOutput(next.value)).toMatchObject({
      type: 'json',
      value: { clarifications: [{ question: expectedPrompt, userReply: agent.name + ' answer' }] },
    })
  }
  await Promise.all([
    invoke({ name: 'First', url: first.origin }, second.origin, question),
    invoke({ name: 'Second', url: second.origin }, first.origin, 'Please provide more information.'),
  ])
  for (const [name, endpoint] of [
    ['First', first],
    ['Second', second],
  ] as const) {
    expect(endpoint.messages).toHaveLength(2)
    expect(endpoint.messages[0]).toMatchObject({ parts: [{ text: name + ' request' }] })
    expect(endpoint.messages[1]).toMatchObject({
      taskId: 'task-1',
      contextId: 'context-1',
      parts: [{ text: name + ' answer' }],
    })
  }
  expect(hooks.size).toBe(0)
})

it.each([
  { scenario: 'no follow-up', clarifications: [] },
  {
    scenario: 'two follow-ups',
    clarifications: [
      { question: 'Which company?', userReply: 'AAPL' },
      { question: 'Which reporting period?', userReply: 'Latest annual report' },
    ],
  },
])('preserves the model-facing result for $scenario', async ({ clarifications }) => {
  const { origin } = await startAgent('Brief', ...clarifications.map(({ question }) => question))
  const ask = vi.fn()
  for (const { userReply } of clarifications) ask.mockResolvedValueOnce({ status: 'answered', text: userReply })
  const ctx = { callId: crypto.randomUUID(), abortSignal: new AbortController().signal, ask }
  const run = runA2ATool({ name: 'Brief', url: origin }, 'ZQXQX', ctx as unknown as WorkflowToolContext)
  let next = await run.next()
  while (!next.done) next = await run.next()
  expect(ask).toHaveBeenCalledTimes(clarifications.length)
  expect(toModelOutput(next.value)).toEqual({
    type: 'json',
    value: {
      state: 'TASK_STATE_COMPLETED',
      parts: [],
      artifacts: [{ artifactId: 'result', name: '', parts: [{ data: { name: 'Brief' } }] }],
      ...(clarifications.length ? { clarifications } : {}),
    },
  })
})
