import type { McpServer } from '@modelcontextprotocol/server'
import { McpEvents } from '@upstash/mcp-toolkit/events'
import { QStashDelivery, RedisSubscriptionStore } from '@upstash/mcp-toolkit/upstash'
import { registerCompanyInfoChanged } from './company-info-events'

export { validateEventNameHeader } from './headers'

const productionDomain = process.env.VERCEL_PROJECT_PRODUCTION_URL
const deliveryUrl =
  process.env.MCP_EVENTS_DELIVERY_URL || (productionDomain ? `https://${productionDomain}/api/events` : '')

export function isEventDeliveryConfigured() {
  return Boolean(
    deliveryUrl &&
    process.env.MCP_EVENTS_SECRET_KEY &&
    process.env.MCP_EVENTS_TOKEN &&
    process.env.UPSTASH_REDIS_REST_URL &&
    process.env.UPSTASH_REDIS_REST_TOKEN &&
    process.env.QSTASH_TOKEN &&
    process.env.QSTASH_CURRENT_SIGNING_KEY &&
    process.env.QSTASH_NEXT_SIGNING_KEY,
  )
}

const events = new McpEvents({
  maxSubscriptions: 50,
  store: new RedisSubscriptionStore({ prefix: 'sp500:mcp:events:' }),
  delivery: new QStashDelivery({ url: deliveryUrl }),
  principal: ({ auth }) => {
    if (!auth?.scopes.includes('events') || !isEventDeliveryConfigured()) {
      throw new Error('Event subscription unavailable')
    }
    return auth.clientId
  },
})

export const emitCompanyInfoChanged = registerCompanyInfoChanged(events)
export const deliverEvent = events.createDeliveryHandler()

export function registerEvents(server: McpServer) {
  server.server.registerCapabilities({ extensions: { 'io.modelcontextprotocol/events': {} } })
  events.attach(server)
}

export function verifyEventToken(_request: Request, bearerToken?: string) {
  if (bearerToken && bearerToken === process.env.MCP_EVENTS_TOKEN) {
    // Keep the subscriber identity stable when the bearer token rotates.
    return { token: bearerToken, clientId: 'sp500-mcp-events', scopes: ['events'] }
  }
}
