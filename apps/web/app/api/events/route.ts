import { deliverEvent, isEventDeliveryConfigured } from '../../mcp/events'

export function POST(request: Request) {
  if (!isEventDeliveryConfigured()) {
    return new Response('Events are not configured', { status: 503 })
  }
  return deliverEvent(request)
}
