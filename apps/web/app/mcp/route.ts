import { createMcpHandler, getPublicOrigin, withMcpAuth } from 'mcp-handler'
import { registerEvents, validateEventNameHeader, verifyEventToken } from './events'
import { runWithRequestOrigin } from './request-context'
import { registerTools } from './tools'

const mcpHandler = createMcpHandler(
  server => {
    registerTools(server)
    registerEvents(server)
  },
  {
    serverInfo: {
      name: 'SP500-mcp',
      version: '2.0.0',
    },
    verboseLogs: false,
  },
)

const handleMcpWithOptionalAuth = withMcpAuth(mcpHandler, verifyEventToken)

async function handleMcpRequest(request: Request) {
  const headerError = await validateEventNameHeader(request)
  if (headerError) {
    return headerError
  }

  return runWithRequestOrigin(getPublicOrigin(request), () => handleMcpWithOptionalAuth(request))
}

export { handleMcpRequest as GET, handleMcpRequest as POST }
