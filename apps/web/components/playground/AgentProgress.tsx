import { Circle, CircleCheck } from 'lucide-react'
import { Spinner } from '@workspace/ui/components/spinner'
import { TraceDescription, TraceIcon, TraceLine, TraceTitle } from '@workspace/ui/components/trace'

export function AgentProgress({
  messages,
  running,
  completed,
}: {
  messages: string[]
  running: boolean
  completed: boolean
}) {
  if (!messages.length) {
    return null
  }

  return (
    <ol aria-label="Agent progress" className="space-y-2">
      {messages.map((message, index) => {
        const active = running && index === messages.length - 1
        return (
          <li key={index}>
            <TraceLine status={active ? 'running' : undefined}>
              <TraceIcon>
                {active ? <Spinner /> : completed ? <CircleCheck /> : <Circle className="size-2" />}
              </TraceIcon>
              <TraceTitle className="wrap-anywhere whitespace-pre-wrap">{message}</TraceTitle>
              {completed ? (
                <TraceDescription>Done</TraceDescription>
              ) : (
                active && <TraceDescription>Running</TraceDescription>
              )}
            </TraceLine>
          </li>
        )
      })}
    </ol>
  )
}
