import { createMcpHandler, getPublicOrigin } from 'mcp-handler'
import { registerEvents, validateEventNameHeader } from './events'
import { runWithRequestOrigin } from './request-context'
import { registerTools } from './tools'

const mcpHandler = createMcpHandler(
  server => {
    registerTools(server)
    registerEvents(server)
  },
  {
    serverInfo: { name: 'SP500-MCP', version: '2.0.0' },
    verboseLogs: false,
  },
)

async function handleMcpRequest(request: Request) {
  const headerError = await validateEventNameHeader(request)
  if (headerError) {
    return headerError
  }

  return runWithRequestOrigin(getPublicOrigin(request), () => mcpHandler(request))
}

export { handleMcpRequest as GET, handleMcpRequest as POST }
