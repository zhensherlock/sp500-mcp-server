import { randomUUID, timingSafeEqual } from 'node:crypto'
import { emitCompanyInfoChanged, isEventDeliveryConfigured } from '@/app/mcp/events'
import { companyInfoUpdate, getCompanyInfoNotifications } from '@/app/mcp/events/company-info-events'

export async function POST(request: Request) {
  const secret = process.env.SUPABASE_WEBHOOK_SECRET
  if (!secret) {
    return new Response('Supabase webhook is not configured', { status: 503 })
  }

  const expected = Buffer.from(`Bearer ${secret}`)
  const received = Buffer.from(request.headers.get('authorization') ?? '')
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return new Response('Invalid webhook credential', { status: 401 })
  }

  const update = companyInfoUpdate.safeParse(await request.json().catch(() => null))
  if (!update.success) {
    return new Response('Expected a public.company_info UPDATE with both rows', { status: 400 })
  }

  const notifications = getCompanyInfoNotifications(update.data)
  if (!notifications.length) {
    return new Response(null, { status: 204 })
  }
  if (!isEventDeliveryConfigured()) {
    return new Response('Events are not configured', { status: 503 })
  }

  const eventId = randomUUID()
  await Promise.all(notifications.map(data => emitCompanyInfoChanged(data, { eventId })))
  return Response.json({ eventId }, { status: 202 })
}
