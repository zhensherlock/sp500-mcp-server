import type { McpEvents } from '@upstash/mcp-toolkit/events'
import { z } from 'zod'
import { companyInfoFields, companyInfoSchema } from '../utils/company-info'

export const companyInfoUpdate = z.object({
  schema: z.literal('public'),
  table: z.literal('company_info'),
  type: z.literal('UPDATE'),
  old_record: companyInfoSchema,
  record: companyInfoSchema,
})

const symbol = z.string().trim().toUpperCase().min(1)
const value = z.union([z.string(), z.number(), z.null()])
const change = z.union([
  z.strictObject({ field: z.literal('longBusinessSummary') }),
  z.strictObject({ field: companyInfoFields.exclude(['longBusinessSummary']), oldValue: value, newValue: value }),
])

export function getCompanyInfoNotifications({
  old_record: previous,
  record: current,
}: z.infer<typeof companyInfoUpdate>) {
  const changes: z.infer<typeof change>[] = []
  for (const field of companyInfoFields.options) {
    if (previous[field] === current[field]) {
      continue
    }
    if (field === 'longBusinessSummary') {
      changes.push({ field })
    } else {
      changes.push({ field, oldValue: previous[field], newValue: current[field] })
    }
  }
  if (!changes.length) {
    return []
  }

  // On a rename, subscriptions to either ticker refer to this same database update.
  const symbols = new Set([previous.symbol, current.symbol].map(ticker => ticker?.trim().toUpperCase()))
  return [...symbols].filter((ticker): ticker is string => Boolean(ticker)).map(symbol => ({ symbol, changes }))
}

export function registerCompanyInfoChanged(events: McpEvents) {
  return events.registerEvent('company_info.changed', {
    description: 'Changes to the fields returned by get_company_info for the subscribed stock symbol.',
    input: z.strictObject({ symbol }),
    payload: z.strictObject({ symbol, changes: z.array(change).min(1) }),
    authorize: () => true,
  }).emit
}
