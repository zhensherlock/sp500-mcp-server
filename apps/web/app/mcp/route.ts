import { createMcpHandler, getPublicOrigin } from 'mcp-handler'
import { runWithRequestOrigin } from './request-context'
import { registerTools } from './tools'

const mcpHandler = createMcpHandler(
  server => {
    registerTools(server)
  },
  {
    serverInfo: {
      name: 'SP500-mcp',
      version: '2.0.0',
    },
    verboseLogs: false,
  },
)

function handler(request: Request) {
  return runWithRequestOrigin(getPublicOrigin(request), () => mcpHandler(request))
}

export { handler as GET, handler as POST }
