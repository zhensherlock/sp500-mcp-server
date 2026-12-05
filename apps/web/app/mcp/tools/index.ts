import type { McpServer } from '@modelcontextprotocol/server'
import { registerGetCompanyInfoTool } from './get-company-info-tool'
import { registerGetCompanyNewsTool } from './get-company-news-tool'
import { registerGetCompanyOfficersTool } from './get-company-officers-tool'
import { registerGetCompanyFilingsTool } from './get-company-filings-tool'
import { registerGetCompanyFinancialsTool } from './get-company-financials-tool'
import { registerGetCompanyPriceDataTool } from './get-company-price-data-tool'

export function registerTools(server: McpServer) {
  registerGetCompanyInfoTool(server)
  registerGetCompanyNewsTool(server)
  registerGetCompanyOfficersTool(server)
  registerGetCompanyFilingsTool(server)
  registerGetCompanyFinancialsTool(server)
  registerGetCompanyPriceDataTool(server)
}
