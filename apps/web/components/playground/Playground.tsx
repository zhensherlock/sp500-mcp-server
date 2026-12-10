'use client'

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useEveAgent, type EveMessage, type Interaction } from 'eve/react'
import { activeTurn, activity, idle, interactions as sessionInteractions, openInteractions } from 'eve/events'
import { Streamdown } from 'streamdown'
import { ArrowRight, ArrowUp, Bot, Check, Circle, AlertCircle, FileJson, Info, Square } from 'lucide-react'
import { Button } from '@workspace/ui/components/button'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@workspace/ui/components/alert'
import { Message as ConversationMessage, MessageContent } from '@workspace/ui/components/message'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@workspace/ui/components/sidebar'
import { Skeleton } from '@workspace/ui/components/skeleton'
import { Spinner } from '@workspace/ui/components/spinner'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@workspace/ui/components/tooltip'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@workspace/ui/components/empty'
import { Field, FieldGroup, FieldLabel } from '@workspace/ui/components/field'
import { Input } from '@workspace/ui/components/input'
import { Questionnaire } from '@workspace/ui/components/questionnaire'
import { InputGroup, InputGroupAddon, InputGroupTextarea } from '@workspace/ui/components/input-group'
import { cn } from '@workspace/ui/lib/utils'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@workspace/ui/components/message-scroller'
import { companyTools, isMcpAppToolOutput } from '@/lib/mcp-apps/contracts'
import { MAX_A2A_INPUT_LENGTH } from '@/lib/playground/a2a'
import { a2aAgents } from '@/lib/playground/a2a-agents'
import { messagesInEventOrder } from '@/lib/playground/message-order'
import { saveConversation, sessionPosition, type SavedSession } from '@/lib/playground/history'
import { sessionUnavailable } from '@/lib/playground/session-status'
import { AgentProgress } from './AgentProgress'
import { CompanyChoice } from './CompanyChoice'
import { ConversationContext } from './ConversationContext'
import { ConversationSidebar } from './ConversationSidebar'
import { FollowLatestMessage, ResumeAutoScroll, UserMessage } from './ConversationTranscript'
import { McpAppCard } from './McpAppCard'
import { Reasoning } from './Reasoning'
import { ToolCard, ToolData } from './ToolCard'

type Configuration = { configured: boolean; model: string; engine: string; contextWindow?: number }
const STORAGE = 'sp500-research-sessions-v1'

const examples = [
  {
    title: 'Explore NVIDIA',
    text: 'Give me an overview of NVIDIA, its leadership, and recent news.',
    detail: 'Overview · Leadership · News',
  },
  {
    title: 'Compare Apple & Microsoft',
    text: 'Compare Apple and Microsoft using their latest available financials. Explain the reporting periods and key differences.',
    detail: 'Multiple companies · Financials',
  },
  {
    title: 'Research Tesla',
    text: 'Research Tesla: review recent news, SEC filings, and available price history. Summarize what the data shows.',
    detail: 'News · Filings · Price history',
  },
  {
    title: 'Get a company brief',
    text: 'Give me a company brief on Apple with its latest annual financials and recent news.',
    detail: 'Apple · Annual financials · News',
  },
]

export function Playground() {
  const [config, setConfig] = useState<Configuration>()
  const [error, setError] = useState<string>()
  const [saved, setSaved] = useState<SavedSession[]>([])
  const savedRef = useRef<SavedSession[]>([])
  const [activeId, setActiveId] = useState<string>()
  const [selected, setSelected] = useState<SavedSession>()
  const [key, setKey] = useState('new')
  const [draft, setDraft] = useState('')
  const [storageError, setStorageError] = useState<string>()
  const startNew = useCallback((draft = '') => {
    setDraft(draft)
    setSelected(undefined)
    setActiveId(undefined)
    setKey(crypto.randomUUID())
  }, [])
  const bootstrap = useCallback(() => {
    setError(undefined)
    fetch('/api/playground/session', { method: 'POST' })
      .then(async response => {
        const data = await response.json()
        if (!response.ok) {
          throw new Error(data.error ?? 'Could not start the playground.')
        }
        setConfig(data)
      })
      .catch(error => setError(error.message))
  }, [])
  useEffect(() => {
    bootstrap()
    try {
      const items = JSON.parse(localStorage.getItem(STORAGE) ?? '[]') as SavedSession[]
      const valid = Array.isArray(items)
        ? items.filter(item => item?.id && item.session?.sessionId && Array.isArray(item.events)).slice(0, 12)
        : []
      savedRef.current = valid
      setSaved(valid)
      const latest = valid[0]
      if (latest) {
        setSelected(latest)
        setKey(latest.id)
        setActiveId(latest.id)
      }
    } catch {
      setStorageError('Saved conversations could not be loaded.')
    }
  }, [bootstrap])

  const persist = useCallback((item: SavedSession, activate: boolean) => {
    const next = saveConversation(savedRef.current, item)
    savedRef.current = next
    setSaved(next)
    if (activate) {
      setActiveId(item.id)
    }
    try {
      localStorage.setItem(STORAGE, JSON.stringify(next))
    } catch {
      setStorageError('Browser storage is full. This conversation will remain available until you close the page.')
    }
  }, [])

  return (
    <TooltipProvider>
      <SidebarProvider className="relative min-h-0 flex-1">
        <ConversationSidebar
          sessions={saved}
          activeId={activeId}
          onNew={startNew}
          onSelect={item => {
            if (activeId === item.id) {
              return
            }
            setDraft('')
            setSelected(item)
            setKey(item.id)
            setActiveId(item.id)
          }}
          onRemove={id => {
            const next = savedRef.current.filter(entry => entry.id !== id)
            savedRef.current = next
            setSaved(next)
            try {
              localStorage.setItem(STORAGE, JSON.stringify(next))
            } catch {
              setStorageError('Could not update browser storage.')
            }
            if (activeId === id) {
              startNew()
            }
          }}
        />
        <SidebarInset className="min-h-0 min-w-0">
          <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2 md:hidden">
            <SidebarTrigger />
            <span className="text-sm text-muted-foreground">Conversations</span>
          </div>
          {error ? (
            <Alert variant="destructive" className="m-4 w-auto">
              <AlertCircle />
              <AlertTitle>Could not connect to the workspace</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
              <AlertAction>
                <Button variant="outline" size="sm" onClick={bootstrap}>
                  Retry
                </Button>
              </AlertAction>
            </Alert>
          ) : !config ? (
            <div
              role="status"
              aria-label="Preparing workspace"
              className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-5 px-8"
            >
              <Skeleton className="h-10 w-3/4" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-36 w-full rounded-2xl" />
            </div>
          ) : (
            <ResearchSession
              key={key}
              initial={selected}
              initialInput={draft}
              config={config}
              persist={persist}
              onStartNew={startNew}
            />
          )}
          {storageError && (
            <Alert variant="destructive" className="mx-4 mb-3 w-auto">
              <AlertCircle />
              <AlertDescription>{storageError}</AlertDescription>
            </Alert>
          )}
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}

function ResearchSession({
  initial,
  initialInput,
  config,
  persist,
  onStartNew,
}: {
  initial?: SavedSession
  initialInput: string
  config: Configuration
  persist: (item: SavedSession, activate: boolean) => void
  onStartNew: (draft: string) => void
}) {
  const agent = useEveAgent({
    baseUrl: '/api/playground',
    initialSession: initial?.session,
    initialEvents: initial?.events,
    resume: Boolean(initial),
    followWhile: view => !idle(view) || activeTurn(view) !== undefined,
  })
  const [input, setInput] = useState(initialInput)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [autoScrollPaused, setAutoScrollPaused] = useState(false)
  const pauseAutoScroll = useCallback(() => setAutoScrollPaused(true), [])
  const [commandError, setCommandError] = useState<Error>()
  const [context, setContext] = useState<unknown>()
  const messages = useMemo(() => messagesInEventOrder(agent.messages, agent.events), [agent.messages, agent.events])
  const latestUserMessageId = messages.findLast(message => message.role === 'user')?.id
  const currentTurn = activeTurn(agent.view)
  const interactions = openInteractions(agent.view)
  const agentQuestions = useMemo(() => sessionInteractions(agent.view).filter(isAgentTextQuestion), [agent.view])
  const otherInteractions = interactions.filter(interaction => !isAgentTextQuestion(interaction))
  const waitingForText = interactions.some(interaction => interaction.request.allowFreeform)
  const restoring = agent.status === 'resuming'
  const unavailable = sessionUnavailable(agent.view, agent.error, commandError)
  const busy = !restoring && !unavailable && (agent.status !== 'idle' || Boolean(currentTurn))
  const thinking = activity(agent.view).kind === 'thinking'
  const streamingContent = messages
    .at(-1)
    ?.parts.some(part => (part.type === 'reasoning' || part.type === 'text') && part.state === 'streaming')
  const pendingTool = messages
    .at(-1)
    ?.parts.some(part => part.type === 'tool' && !['completed', 'failed', 'rejected', 'cancelled'].includes(part.state))
  const pending =
    busy &&
    !streamingContent &&
    !pendingTool &&
    (thinking && !interactions.length ? (
      <Reasoning text="" running />
    ) : (
      <div role="status" className="flex items-center gap-2 text-sm leading-6 text-muted-foreground">
        <Spinner aria-hidden="true" />
        {waitingForText
          ? 'Waiting for your reply'
          : interactions.length
            ? 'Waiting for your choice'
            : 'Research in progress…'}
      </div>
    ))
  const hasMessages = messages.length > 0
  const title =
    agent.messages
      .find(message => message.role === 'user')
      ?.parts.find(part => part.type === 'text')
      ?.text.slice(0, 70) ?? 'Untitled research'

  const snapshot = useRef({ session: agent.session, events: agent.events, title })
  snapshot.current = { session: agent.session, events: agent.events, title }

  useEffect(() => {
    let savedPosition = sessionPosition(initial)
    let mounted = true
    const save = () => {
      const { session, events, title } = snapshot.current
      if (!session || !events.length) {
        return
      }
      const position = sessionPosition({ session, events, title })
      if (position === savedPosition) {
        return
      }
      savedPosition = position
      persist({ id: session.sessionId, title, session, events, updated: Date.now() }, !initial && mounted)
    }
    const timer = setInterval(save, 1000)
    window.addEventListener('pagehide', save)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pagehide', save)
      mounted = false
      save()
    }
  }, [persist, initial])

  const send = useCallback(
    (text: string) => {
      if (!text.trim() || !config.configured || restoring || busy || unavailable) {
        return
      }
      setAutoScrollPaused(false)
      setCommandError(undefined)
      agent
        .send(text.trim(), context ? { clientContext: { appSelection: JSON.stringify(context) } } : undefined)
        .then(() => setInput(''))
        .catch(error => setCommandError(error))
    },
    [agent, config.configured, context, restoring, busy, unavailable],
  )
  const onContext = useCallback((value: unknown) => setContext(value), [])
  const composer = (
    <form
      onSubmit={event => {
        event.preventDefault()
        send(input)
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="research-question" className="sr-only">
            Research question
          </FieldLabel>
          <InputGroup className="rounded-2xl bg-card shadow-sm">
            <InputGroupTextarea
              ref={inputRef}
              id="research-question"
              placeholder="Ask about a company, or compare a few…"
              value={input}
              onChange={event => setInput(event.target.value)}
              maxLength={16000}
              disabled={!config.configured}
              className="min-h-24 resize-none px-5 pt-5 text-wrap"
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (!busy) {
                    send(input)
                  }
                }
              }}
            />
            <InputGroupAddon align="block-end" className="justify-end px-4 pb-4">
              <SessionSyncStatus active={restoring} />
              <ConversationContext view={agent.view} model={config.model} contextWindow={config.contextWindow} />
              <Tooltip>
                <TooltipTrigger asChild>
                  {busy ? (
                    <Button
                      type="button"
                      size="icon-lg"
                      variant="outline"
                      aria-label="Stop research"
                      onClick={() => agent.cancel().catch(error => setCommandError(error))}
                    >
                      <Square />
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      size="icon-lg"
                      aria-label="Send question"
                      disabled={!input.trim() || !config.configured || restoring || unavailable}
                    >
                      <ArrowUp />
                    </Button>
                  )}
                </TooltipTrigger>
                <TooltipContent>{busy ? 'Stop research' : 'Send question'}</TooltipContent>
              </Tooltip>
            </InputGroupAddon>
          </InputGroup>
        </Field>
      </FieldGroup>
    </form>
  )
  const sourceNote = (
    <p className="text-center text-[11px] leading-5 text-muted-foreground">
      Inspect the sources. Data availability and reporting dates vary by company.
    </p>
  )

  return (
    <MessageScrollerProvider
      autoScroll={agent.messages.length > 0 && !autoScrollPaused}
      defaultScrollPosition={initial ? 'end' : 'start'}
    >
      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport
          ref={viewportRef}
          aria-label="Research conversation"
          className={autoScrollPaused ? '[overflow-anchor:none]' : undefined}
        >
          <MessageScrollerContent
            ref={contentRef}
            className={cn(
              'mx-auto w-full max-w-5xl gap-5 px-4 py-6 sm:px-8',
              !hasMessages && 'max-w-3xl justify-center py-4 sm:py-8 lg:pb-24',
            )}
          >
            {!config.configured && (
              <MessageScrollerItem>
                <Alert>
                  <Info />
                  <AlertTitle>Connect a model to start researching</AlertTitle>
                  <AlertDescription>
                    Add <code className="text-xs">OPENAI_API_KEY</code> to the server environment, then restart the app.
                    Your key stays on the server.
                  </AlertDescription>
                </Alert>
              </MessageScrollerItem>
            )}
            {!hasMessages ? (
              <MessageScrollerItem>
                <div className="flex flex-col gap-6">
                  <Empty className="items-stretch gap-8 p-0 text-left">
                    <EmptyHeader className="max-w-none items-start gap-3">
                      <EmptyTitle>
                        <h1 className="text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
                          What are you researching?
                        </h1>
                      </EmptyTitle>
                      <EmptyDescription>
                        Explore companies, compare fundamentals, and follow the evidence.
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent className="max-w-none items-stretch gap-4">
                      {composer}
                      <div className="flex items-center gap-1 overflow-x-auto p-1">
                        <span className="shrink-0 text-xs text-muted-foreground">Try asking</span>
                        {examples.map(example => (
                          <Button
                            key={example.title}
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="min-h-11"
                            title={example.detail}
                            onClick={() => {
                              setInput(example.text)
                              inputRef.current?.focus()
                            }}
                          >
                            {example.title}
                            <ArrowRight data-icon="inline-end" />
                          </Button>
                        ))}
                      </div>
                    </EmptyContent>
                  </Empty>
                  {sourceNote}
                </div>
              </MessageScrollerItem>
            ) : (
              <>
                {messages.map(message =>
                  message.role !== 'user' &&
                  !message.parts.length &&
                  !(message === messages.at(-1) && pending) ? null : (
                    <MessageScrollerItem key={message.id} messageId={message.id}>
                      <Message
                        message={message}
                        agentQuestions={agentQuestions}
                        replyDisabled={restoring || Boolean(unavailable)}
                        onReply={(interactionId, text) => agent.respond([{ interactionId, text }])}
                        onMessage={send}
                        onContext={onContext}
                        onToolExpand={pauseAutoScroll}
                        pending={message === messages.at(-1) ? pending : undefined}
                      />
                    </MessageScrollerItem>
                  ),
                )}
              </>
            )}
            {otherInteractions.map(interaction => (
              <MessageScrollerItem key={interaction.interactionId} messageId={interaction.interactionId}>
                {interaction.request.options?.length || !interaction.request.allowFreeform ? (
                  <CompanyChoice
                    prompt={interaction.request.prompt}
                    options={interaction.request.options ?? []}
                    disabled={restoring || unavailable}
                    onChoose={optionId => agent.respond([{ interactionId: interaction.interactionId, optionId }])}
                  />
                ) : null}
                {interaction.request.allowFreeform && (
                  <ResearchTextReply
                    prompt={interaction.request.prompt}
                    disabled={restoring || Boolean(unavailable)}
                    onReply={text => agent.respond([{ interactionId: interaction.interactionId, text }])}
                  />
                )}
              </MessageScrollerItem>
            ))}
            {(unavailable || agent.error || commandError) && (
              <MessageScrollerItem>
                <Alert variant={unavailable ? 'default' : 'destructive'}>
                  <AlertCircle />
                  <AlertTitle>{unavailable ? 'Conversation ended' : 'Connection interrupted'}</AlertTitle>
                  <AlertDescription>
                    <p>
                      {unavailable
                        ? 'Previous messages remain available here. Start a new conversation to continue; your draft will be kept.'
                        : (commandError ?? agent.error)?.message}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (unavailable) {
                          onStartNew(input)
                          return
                        }
                        setCommandError(undefined)
                        agent.resume().catch(error => setCommandError(error))
                      }}
                    >
                      {unavailable ? 'Start new conversation' : 'Reconnect session'}
                    </Button>
                  </AlertDescription>
                </Alert>
              </MessageScrollerItem>
            )}
            {pending && messages.at(-1)?.role !== 'assistant' && <MessageScrollerItem>{pending}</MessageScrollerItem>}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        {autoScrollPaused ? (
          <ResumeAutoScroll viewport={viewportRef} content={contentRef} onResume={() => setAutoScrollPaused(false)} />
        ) : (
          hasMessages && (
            <MessageScrollerButton aria-label="Scroll to bottom" className="rounded-full shadow-sm" size="icon" />
          )
        )}
      </MessageScroller>
      {hasMessages && (
        <div className="shrink-0 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-4 sm:px-8">
            {composer}
            {sourceNote}
          </div>
        </div>
      )}
      <FollowLatestMessage messageId={latestUserMessageId} />
    </MessageScrollerProvider>
  )
}

function isAgentTextQuestion({ call, request }: Interaction) {
  return call && Object.hasOwn(a2aAgents, call.name) && request.allowFreeform && !request.options?.length
}

function ResearchTextReply({
  prompt,
  disabled,
  onReply,
}: {
  prompt: string
  disabled: boolean
  onReply: (text: string) => Promise<unknown>
}) {
  const titleId = useId()
  const [text, setText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(false)

  return (
    <Questionnaire.Root
      className="ms-[calc(--spacing(2)-1px)] max-w-md border-s ps-4"
      onSubmit={async event => {
        event.preventDefault()
        const reply = text.trim()
        if (disabled || submitting || !reply) {
          return
        }
        setSubmitting(true)
        setError(false)
        try {
          await onReply(reply)
        } catch {
          setError(true)
        } finally {
          setSubmitting(false)
        }
      }}
    >
      <Questionnaire.Item name="reply" required className="min-w-0">
        <Questionnaire.Title id={titleId} className="mb-2 text-sm leading-relaxed whitespace-pre-line">
          {prompt}
        </Questionnaire.Title>
        <div className="flex items-center gap-2 [&>:focus-visible]:ring-2 [&>:focus-visible]:ring-inset">
          <Questionnaire.Input
            render={<Input />}
            aria-labelledby={titleId}
            autoComplete="off"
            value={text}
            maxLength={MAX_A2A_INPUT_LENGTH}
            disabled={disabled || submitting}
            onChange={event => setText(event.target.value)}
          />
          <Questionnaire.Submit
            render={<Button variant="secondary" />}
            disabled={disabled || submitting || !text.trim()}
          >
            {submitting && <Spinner aria-hidden="true" />}
            Reply
          </Questionnaire.Submit>
        </div>
        {error && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            Could not send your reply. Try again.
          </p>
        )}
      </Questionnaire.Item>
    </Questionnaire.Root>
  )
}

function Message({
  message,
  agentQuestions,
  replyDisabled,
  onReply,
  onMessage,
  onContext,
  onToolExpand,
  pending,
}: {
  message: EveMessage
  agentQuestions: Interaction[]
  replyDisabled: boolean
  onReply: (interactionId: string, text: string) => Promise<unknown>
  onMessage: (message: string) => void
  onContext: (context: unknown) => void
  onToolExpand: () => void
  pending?: ReactNode
}) {
  if (message.role === 'user') {
    return (
      <UserMessage>
        {message.parts.map((part, index) => (part.type === 'text' ? <span key={index}>{part.text}</span> : null))}
      </UserMessage>
    )
  }
  return (
    <ConversationMessage>
      <MessageContent>
        <article aria-label="Assistant response" className="flex min-w-0 flex-col gap-3 leading-7">
          {message.parts.map((part, index) => {
            if (part.type === 'text') {
              return (
                <Streamdown key={part.id ?? index} isAnimating={part.state === 'streaming'}>
                  {part.text}
                </Streamdown>
              )
            }
            if (part.type === 'reasoning') {
              return <Reasoning key={part.id ?? index} text={part.text} running={part.state === 'streaming'} />
            }
            if (part.type === 'tool') {
              if (part.state === 'completed' && isMcpAppToolOutput(part.output)) {
                return (
                  <McpAppCard
                    key={part.callId}
                    callId={part.callId}
                    input={part.input}
                    output={part.output}
                    onMessage={onMessage}
                    onContext={onContext}
                    onExpand={onToolExpand}
                  />
                )
              }
              const subagent = Object.entries(a2aAgents).find(([name]) => name === part.name)?.[1]
              const agentOutput = subagent && part.output && typeof part.output === 'object' ? part.output : undefined
              const progress =
                agentOutput && 'progress' in agentOutput && Array.isArray(agentOutput.progress)
                  ? agentOutput.progress.filter(
                      (message): message is string => typeof message === 'string' && !!message.trim(),
                    )
                  : []
              const failed =
                part.state === 'failed' || Boolean(agentOutput && 'error' in agentOutput && agentOutput.error)
              const completedAgent = Boolean(subagent) && part.state === 'completed' && !failed
              const running = !['completed', 'failed', 'rejected', 'cancelled'].includes(part.state)
              const questions = agentQuestions.filter(question => question.call?.callId === part.callId)
              const waiting = questions.some(question => question.status === 'open')
              const details = part.error ?? part.output ?? part.input ?? part.inputText
              const title = subagent
                ? `${subagent.name} Agent`
                : Object.entries(companyTools).find(([name]) => name === part.name)?.[1].title ||
                  part.label ||
                  part.name
              const card = (
                <ToolCard
                  title={title}
                  icon={
                    subagent ? (
                      <Bot aria-hidden="true" />
                    ) : part.state === 'completed' ? (
                      <Check />
                    ) : !running ? (
                      <Circle />
                    ) : (
                      <Spinner aria-hidden="true" />
                    )
                  }
                  status={failed ? 'error' : running && !waiting ? 'running' : undefined}
                  expandWhileRunning={progress.length > 0}
                  onExpand={subagent ? onToolExpand : undefined}
                  description={
                    waiting ? (
                      <span role="status">Waiting for your reply</span>
                    ) : running ? (
                      progress.length > 0 && (
                        <span role="status" className="block max-w-[45vw] truncate">
                          {progress.at(-1)}
                        </span>
                      )
                    ) : (
                      <span className="capitalize">{failed ? 'Failed' : completedAgent ? 'Complete' : part.state}</span>
                    )
                  }
                >
                  {subagent ? (
                    <div className="flex min-w-0 flex-col gap-2">
                      <AgentProgress messages={progress} running={running && !waiting} completed={completedAgent} />
                      {!running &&
                        (completedAgent ? (
                          <ToolCard title="Structured output (JSON)" icon={<FileJson />} onExpand={onToolExpand}>
                            <ToolData value={details} />
                          </ToolCard>
                        ) : (
                          <ToolData
                            value={agentOutput && 'error' in agentOutput ? agentOutput.error : details}
                            error={failed}
                          />
                        ))}
                    </div>
                  ) : (
                    <ToolData value={details} error={failed} />
                  )}
                </ToolCard>
              )
              return (
                <Fragment key={part.callId}>
                  {card}
                  {questions.map(question => {
                    if (question.status === 'open') {
                      return (
                        <ResearchTextReply
                          key={question.interactionId}
                          prompt={question.request.prompt}
                          disabled={replyDisabled || Boolean(question.answer)}
                          onReply={text => onReply(question.interactionId, text)}
                        />
                      )
                    }
                    if (question.outcome === 'accepted' && question.answer?.text) {
                      return (
                        <UserMessage key={question.interactionId}>
                          <blockquote
                            aria-label="Agent question"
                            className="mb-1.5 max-w-prose border-s-2 border-muted-foreground/40 ps-2.5 text-xs leading-relaxed wrap-anywhere text-muted-foreground"
                          >
                            {question.request.prompt}
                          </blockquote>
                          <p>{question.answer.text}</p>
                        </UserMessage>
                      )
                    }
                    return null
                  })}
                </Fragment>
              )
            }
            return null
          })}
          {pending}
        </article>
      </MessageContent>
    </ConversationMessage>
  )
}

function SessionSyncStatus({ active }: { active: boolean }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!active) {
      setVisible(false)
      return
    }
    const timer = setTimeout(() => setVisible(true), 500)
    return () => clearTimeout(timer)
  }, [active])
  return active && visible ? (
    <span role="status" className="mr-auto flex items-center gap-2 text-xs text-muted-foreground">
      <Spinner aria-hidden="true" />
      Syncing conversation…
    </span>
  ) : null
}
