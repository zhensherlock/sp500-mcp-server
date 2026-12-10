import type { ToolModelOutput, WorkflowStepToolContext, WorkflowToolContext } from 'eve/tools'
import { createHook } from 'eve/workflow'
import { resumeHook } from 'eve/workflow/api'
import {
  MAX_A2A_INPUT_LENGTH,
  type A2AArtifact,
  type A2AContentPart,
  type A2AReply,
  type A2ARequest,
} from '../../lib/playground/a2a'
import type { A2AToolConfig } from '../../lib/playground/a2a-agents'
import { isA2ATaskMissing, streamA2AReply } from '../../lib/playground/a2a-client'

type ProgressEvent = { progress: string } | { done: true }
type RoundResult = Pick<A2AReply, 'state' | 'parts' | 'artifacts' | 'continuation'> | { error: string }
type Clarification = { question: string; userReply: string }
type A2AToolOutput = { progress: string[] } & (
  | { kind: 'progress' }
  | { kind: 'error'; error: string }
  | {
      kind: 'result'
      state: string
      parts: A2AContentPart[]
      artifacts: A2AArtifact[]
      clarifications?: Clarification[]
    }
)
const maxRequests = 6

async function requestAgent(
  name: string,
  url: string,
  request: A2ARequest,
  progressToken: string,
  ctx: WorkflowStepToolContext,
): Promise<RoundResult> {
  'use step'
  const timeout = AbortSignal.timeout(25000)
  const signal = AbortSignal.any([ctx.abortSignal, timeout])
  const reported = new Set<string>()
  try {
    const { state, parts, artifacts, continuation } = await streamA2AReply(url, request, signal, async event => {
      if ('progress' in event && !reported.has(event.progress)) {
        reported.add(event.progress)
        await resumeHook<ProgressEvent>(progressToken, { progress: event.progress })
      }
    })
    return { state, parts, artifacts, continuation }
  } catch (error) {
    if (ctx.abortSignal.aborted) {
      throw error
    }
    if (request.continuation && isA2ATaskMissing(error)) {
      return { error: `The original ${name} task is no longer available.` }
    }
    return {
      error: timeout.aborted ? `${name} did not respond in time.` : `${name} could not complete this request.`,
    }
  } finally {
    if (!ctx.abortSignal.aborted) {
      await resumeHook<ProgressEvent>(progressToken, { done: true })
    }
  }
}

export async function* runA2ATool(
  { name, url }: A2AToolConfig,
  request: string,
  ctx: WorkflowToolContext,
): AsyncGenerator<A2AToolOutput, A2AToolOutput> {
  let text = request
  let continuation: A2ARequest['continuation']
  let progress: string[] = []
  const clarifications: Clarification[] = []

  for (let round = 0; round < maxRequests; round++) {
    const hook = createHook<ProgressEvent>()
    let result: RoundResult
    try {
      await hook.getConflict()
      const worker = requestAgent(name, url, { id: `${ctx.callId}-${round}`, text, continuation }, hook.token, ctx)
      // The hook carries ordered updates, while a rejected step also unblocks the reader.
      const failed = worker.then(() => new Promise<never>(() => {}))
      const events = hook[Symbol.asyncIterator]()
      while (true) {
        const next = await Promise.race([events.next(), failed])
        if (next.done || 'done' in next.value) {
          break
        }
        progress = [...progress, next.value.progress]
        yield { kind: 'progress', progress }
      }
      result = await worker
    } finally {
      hook.dispose()
    }

    if ('error' in result) {
      return { kind: 'error', progress, error: result.error }
    }
    const message = result.parts?.flatMap(part => ('text' in part ? [part.text] : [])).join('\n')
    continuation = result.continuation
    if (!continuation) {
      if (result.state !== 'TASK_STATE_COMPLETED' && result.state !== 'MESSAGE') {
        return { kind: 'error', progress, error: message || `${name} did not complete the task.` }
      }
      return {
        kind: 'result',
        progress,
        state: result.state,
        ...(clarifications.length ? { clarifications } : {}),
        parts: result.parts ?? [],
        artifacts: result.artifacts ?? [],
      }
    }
    if (round + 1 === maxRequests) {
      break
    }

    const question = message?.trim() ? message : 'Please provide more information.'
    const answer = await ctx.ask({ prompt: question, allowFreeform: true })
    const reply = answer.status === 'answered' ? answer.text?.trim() : undefined
    if (!reply) {
      return { kind: 'error', progress, error: `The question from ${name} was not answered.` }
    }
    if (reply.length > MAX_A2A_INPUT_LENGTH) {
      return { kind: 'error', progress, error: 'Please use a shorter reply.' }
    }
    clarifications.push({ question, userReply: reply })
    text = reply
  }

  return { kind: 'error', progress, error: `${name} asked for more information too many times.` }
}

export function toModelOutput(output: A2AToolOutput): ToolModelOutput {
  if (output.kind === 'error') {
    return { type: 'text', value: output.error }
  }
  if (output.kind === 'progress') {
    return { type: 'text', value: 'The agent did not return a result.' }
  }
  const { state, clarifications, parts, artifacts } = output
  return { type: 'json', value: { state, ...(clarifications?.length ? { clarifications } : {}), parts, artifacts } }
}
