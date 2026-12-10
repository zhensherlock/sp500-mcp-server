import {
  A2A_PROTOCOL_VERSION,
  Part,
  SendMessageRequest,
  TaskState,
  parseSseStream,
  taskStateToJSON,
  type Artifact,
} from '@a2a-js/sdk'
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from '@a2a-js/sdk/client'
import { TaskNotFoundError } from '@a2a-js/sdk/errors'
import {
  a2aContinuation,
  applyA2AUpdate,
  type A2AContentPart,
  type A2ALiveReply,
  type A2AReply,
  type A2ARequest,
  type A2AStreamUpdate,
} from './a2a'

const fetchAgent: typeof fetch = (url, init) => fetch(url, { ...init, cache: 'no-store', redirect: 'error' })
const cardResolver = new DefaultAgentCardResolver({
  fetchImpl: (url, init) => fetchAgent(url, { ...init, signal: AbortSignal.timeout(8000) }),
})

async function connect(origin: string, fetchImpl: typeof fetch) {
  const factory = new ClientFactory({ cardResolver, transports: [new JsonRpcTransportFactory({ fetchImpl })] })
  const client = await factory.createFromUrl(origin)
  if (client.protocolVersion !== A2A_PROTOCOL_VERSION) {
    throw new Error('The agent must support A2A 1.0 JSON-RPC.')
  }
  return client
}

export function isA2ATaskMissing(error: unknown) {
  return error instanceof TaskNotFoundError || (error instanceof Error && error.cause instanceof TaskNotFoundError)
}

type WireParts = { parts?: unknown[] }
type WireReply = {
  result?: {
    message?: WireParts
    task?: { artifacts?: WireParts[]; status?: { message?: WireParts } }
    statusUpdate?: { status?: { message?: WireParts } }
    artifactUpdate?: { artifact?: WireParts }
  }
}

async function* sendWithWire(origin: string, message: SendMessageRequest, signal: AbortSignal) {
  let rawReply: WireReply | undefined
  let mirror: Response | undefined
  const client = await connect(origin, async (url, init) => {
    const response = await fetchAgent(url, init)
    if (response.ok) {
      if (response.headers.get('Content-Type')?.startsWith('text/event-stream')) {
        mirror = response.clone()
      } else {
        rawReply = await response
          .clone()
          .json()
          .catch(() => undefined)
      }
    }
    return response
  })
  let rawEvents: ReturnType<typeof parseSseStream> | undefined
  try {
    // The SDK uses SendMessage internally when the Agent Card does not advertise streaming.
    for await (const { payload } of client.sendMessageStream(message, { signal })) {
      // Read the original frame alongside the decoded event to preserve JSON parts.
      rawEvents ??= mirror && parseSseStream(mirror)
      const rawEvent = (await rawEvents?.next())?.value
      const wire = rawEvent ? (JSON.parse(rawEvent.data) as WireReply) : rawReply
      yield { payload, wire }
    }
  } finally {
    if (rawEvents) {
      void rawEvents.return().catch(() => undefined)
    } else {
      void mirror?.body?.cancel().catch(() => undefined)
    }
  }
}

function contentParts(decoded: Part[], wire?: unknown[]) {
  // Use the original parts when available. The SDK decoder drops a JSON null.
  return (wire ?? decoded.map(Part.toJSON)).flatMap<A2AContentPart>(part => {
    if (!part || typeof part !== 'object') {
      return []
    }
    if ('text' in part && typeof part.text === 'string' && part.text) {
      return [{ text: part.text }]
    }
    if ('data' in part) {
      return [{ data: part.data }]
    }
    return []
  })
}

const activeStates = [TaskState.TASK_STATE_UNSPECIFIED, TaskState.TASK_STATE_SUBMITTED, TaskState.TASK_STATE_WORKING]

export async function streamA2AReply(
  origin: string,
  { id, text, continuation }: A2ARequest,
  signal: AbortSignal,
  emit: (event: A2AStreamUpdate) => void | Promise<void>,
): Promise<A2AReply> {
  const message = SendMessageRequest.fromJSON({
    message: { messageId: id, role: 'ROLE_USER', parts: [{ text }], ...continuation },
    configuration: { returnImmediately: false },
  })
  let live: A2ALiveReply = { progress: [], artifacts: [] }
  let state = TaskState.TASK_STATE_UNSPECIFIED
  let parts: A2AContentPart[] = []
  let messageParts: A2AContentPart[] | undefined
  let taskId = ''
  let contextId = ''

  async function update(event: A2AStreamUpdate) {
    live = applyA2AUpdate(live, event)
    await emit(event)
  }

  function addArtifact(artifact: Artifact, wire?: WireParts, append?: boolean) {
    const { artifactId, name } = artifact
    const previous = live.artifacts.find(item => item.artifactId === artifactId)
    return update({
      artifact: {
        artifactId,
        name: name || previous?.name || '',
        parts: [...(append && previous ? previous.parts : []), ...contentParts(artifact.parts, wire?.parts)],
      },
    })
  }

  for await (const { payload, wire } of sendWithWire(origin, message, signal)) {
    if (!payload) {
      continue
    }
    const { value } = payload
    if (payload.$case === 'message') {
      messageParts = contentParts(payload.value.parts, wire?.result?.message?.parts)
      continue
    }

    if ('status' in value) {
      taskId = 'id' in value ? value.id : value.taskId
      contextId = value.contextId
      state = value.status?.state ?? state
      const wireStatus = 'id' in value ? wire?.result?.task?.status : wire?.result?.statusUpdate?.status
      parts = contentParts(value.status?.message?.parts ?? [], wireStatus?.message?.parts)
      if (activeStates.includes(state)) {
        const progress = parts.flatMap(part => ('text' in part ? [part.text] : [])).join('\n')
        if (progress && progress !== live.progress.at(-1)) {
          await update({ progress })
        }
      }
    }
    if (payload.$case === 'task') {
      for (const [index, artifact] of payload.value.artifacts.entries()) {
        await addArtifact(artifact, wire?.result?.task?.artifacts?.[index])
      }
    } else if (payload.$case === 'artifactUpdate' && payload.value.artifact) {
      await addArtifact(payload.value.artifact, wire?.result?.artifactUpdate?.artifact, payload.value.append)
    }
  }

  if (messageParts) {
    return { ...live, state: 'MESSAGE', parts: messageParts }
  }
  if (activeStates.includes(state)) {
    throw new Error('The Agent stream ended without a task outcome.')
  }
  const waiting = state === TaskState.TASK_STATE_INPUT_REQUIRED
  return {
    ...live,
    state: taskStateToJSON(state),
    parts: waiting || !live.artifacts.length || state !== TaskState.TASK_STATE_COMPLETED ? parts : [],
    continuation: waiting ? a2aContinuation.parse({ taskId, contextId }) : undefined,
  }
}
