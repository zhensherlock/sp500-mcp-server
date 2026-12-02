export type A2AToolConfig = {
  name: string
  url: string
}

export const a2aAgents = {
  get_company_brief: {
    name: 'Company Brief',
    url: 'https://company-brief-agent-lemon.vercel.app',
  },
} satisfies Record<string, A2AToolConfig>
