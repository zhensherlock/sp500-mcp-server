import { defineWorkflowTool } from 'eve/tools'
import { z } from 'zod'
import { a2aQuestion } from '@/lib/playground/a2a'
import { a2aAgents } from '@/lib/playground/a2a-agents'
import { runA2ATool, toModelOutput } from '../lib/a2a-tool'

export default defineWorkflowTool({
  description:
    'Use when the user requests a company brief covering the profile, annual financials, and recent news. Include all requested S&P 500 company names or tickers and relevant context in one call. For a standalone stock price or SEC filing request, use the corresponding research tool.',
  inputSchema: z.object({ request: a2aQuestion }),
  async *execute({ request }, ctx) {
    'use workflow'
    return yield* runA2ATool(a2aAgents.get_company_brief, request, ctx)
  },
  toModelOutput,
})
