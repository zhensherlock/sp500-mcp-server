import { z } from 'zod'

export const MAX_A2A_INPUT_LENGTH = 512

export const a2aContinuation = z.object({ taskId: z.string().min(1).max(160), contextId: z.string().min(1).max(160) })
export const a2aQuestion = z.string().trim().min(1).max(MAX_A2A_INPUT_LENGTH)

export type A2ARequest = { id: string; text: string; continuation?: z.infer<typeof a2aContinuation> }
export type A2AContentPart = { text: string } | { data: unknown }
export type A2AArtifact = { artifactId: string; name: string; parts: A2AContentPart[] }
export type A2ALiveReply = { progress: string[]; artifacts: A2AArtifact[] }
export type A2AReply = A2ALiveReply & {
  state: string
  parts: A2AContentPart[]
  continuation?: z.infer<typeof a2aContinuation>
}

export type A2AStreamUpdate = { progress: string } | { artifact: A2AArtifact }

export function applyA2AUpdate({ progress, artifacts }: A2ALiveReply, update: A2AStreamUpdate): A2ALiveReply {
  if ('progress' in update) {
    return { progress: [...progress, update.progress], artifacts }
  }

  const { artifact } = update
  return {
    progress,
    artifacts: artifacts.some(item => item.artifactId === artifact.artifactId)
      ? artifacts.map(item => (item.artifactId === artifact.artifactId ? artifact : item))
      : [...artifacts, artifact],
  }
}
