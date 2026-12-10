import { QStashDelivery, RedisSubscriptionStore } from '@upstash/mcp-toolkit/upstash'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { POST } from '@/app/api/events/company-info/route'
import * as events from '../../app/mcp/events'
import { companyInfoFields } from '@/app/mcp/utils/company-info'

const row = {
  ...Object.fromEntries(companyInfoFields.options.map(field => [field, null])),
  symbol: 'AAPL',
  longBusinessSummary: 'Previous full summary',
}
const update = { type: 'UPDATE', schema: 'public', table: 'company_info', old_record: row, record: row }

function post(body: unknown, authorization = 'Bearer test-secret') {
  return POST(
    new Request('http://localhost/api/events/company-info', {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_WEBHOOK_SECRET', 'test-secret')
  vi.spyOn(events, 'isEventDeliveryConfigured').mockReturnValue(true)
  vi.spyOn(RedisSubscriptionStore.prototype, 'find').mockResolvedValue(
    ['AAPL', 'NEW', 'MSFT'].map(symbol => ({
      id: symbol,
      event: 'company_info.changed',
      args: { symbol },
      subscriber: 'test',
      url: 'https://subscriber.example.test/events',
      encryptedSecret: 'unused',
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + 60_000,
    })),
  )
  vi.spyOn(QStashDelivery.prototype, 'enqueue').mockResolvedValue(undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('advertises the company_info.changed event with a required symbol', async () => {
  const catalog = await global.client.request(
    { method: 'events/list', params: {} },
    z.object({ events: z.array(z.looseObject({ name: z.string() })) }),
  )
  expect(catalog.events).toContainEqual(
    expect.objectContaining({
      name: 'company_info.changed',
      inputSchema: expect.objectContaining({ required: ['symbol'] }),
      delivery: ['webhook'],
    }),
  )
})

it('groups changed fields for the matching ticker and omits both summary texts', async () => {
  const response = await post({
    ...update,
    record: { ...row, fullTimeEmployees: 1200, longBusinessSummary: 'New summary', internal: 'hidden' },
  })
  expect(response.status).toBe(202)
  const { eventId } = await response.json()
  expect(eventId).toBeTruthy()
  expect(RedisSubscriptionStore.prototype.find).toHaveBeenCalledWith('company_info.changed')
  expect(QStashDelivery.prototype.enqueue).toHaveBeenCalledExactlyOnceWith([
    {
      subscriptionId: 'AAPL',
      envelope: {
        name: 'company_info.changed',
        eventId,
        timestamp: expect.any(String),
        cursor: null,
        data: {
          symbol: 'AAPL',
          changes: [{ field: 'longBusinessSummary' }, { field: 'fullTimeEmployees', oldValue: null, newValue: 1200 }],
        },
      },
    },
  ])
})

it('routes a rename to subscriptions for either symbol with the same event ID', async () => {
  const response = await post({ ...update, record: { ...row, symbol: 'NEW' } })
  expect(response.status).toBe(202)
  const { eventId } = await response.json()
  const jobs = vi.mocked(QStashDelivery.prototype.enqueue).mock.calls.flatMap(([batch]) => batch)
  expect(jobs.map(job => job.subscriptionId).sort()).toEqual(['AAPL', 'NEW'])
  for (const { subscriptionId, envelope } of jobs) {
    expect(envelope).toMatchObject({
      eventId,
      data: {
        symbol: subscriptionId,
        changes: [{ field: 'symbol', oldValue: 'AAPL', newValue: 'NEW' }],
      },
    })
  }
})

it('ignores writes with identical public fields, even when an unlisted column changes', async () => {
  expect((await post({ ...update, record: { ...row, internal: 'new' } })).status).toBe(204)
  expect(RedisSubscriptionStore.prototype.find).not.toHaveBeenCalled()
})

it('rejects an invalid credential, the wrong source and incomplete or malformed updates', async () => {
  expect((await post(update, 'Bearer wrong-value')).status).toBe(401)
  expect((await post(update, '')).status).toBe(401)
  for (const body of [
    { ...update, type: 'INSERT' },
    { ...update, table: 'company_news' },
    { ...update, schema: 'private' },
    { ...update, old_record: { symbol: 'AAPL' } },
    { ...update, record: { ...row, fullTimeEmployees: 'oops' } },
    undefined,
  ]) {
    expect((await post(body)).status).toBe(400)
  }
  vi.stubEnv('SUPABASE_WEBHOOK_SECRET', '')
  expect((await post(update)).status).toBe(503)
  expect(RedisSubscriptionStore.prototype.find).not.toHaveBeenCalled()
})

it('only acknowledges a change after the configured delivery accepts it', async () => {
  const body = { ...update, record: { ...row, phone: '555-0100' } }
  vi.mocked(events.isEventDeliveryConfigured).mockReturnValue(false)
  expect((await post(body)).status).toBe(503)
  expect(QStashDelivery.prototype.enqueue).not.toHaveBeenCalled()
  vi.mocked(events.isEventDeliveryConfigured).mockReturnValue(true)
  vi.mocked(QStashDelivery.prototype.enqueue).mockRejectedValue(new Error('queue unavailable'))
  await expect(post(body)).rejects.toThrow('queue unavailable')
})
