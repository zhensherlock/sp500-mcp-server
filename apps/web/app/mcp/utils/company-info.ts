import { z } from 'zod'

const text = z.string().nullable()

export const companyInfoSchema = z.object({
  symbol: text,
  shortName: text,
  longName: text,
  displayName: text,
  quoteType: text,
  address: text,
  city: text,
  zip: text,
  country: text,
  phone: text,
  website: text,
  irWebsite: text,
  sector: text,
  sectorKey: text,
  industry: text,
  industryKey: text,
  longBusinessSummary: text,
  fullTimeEmployees: z.number().int().nullable(),
})

export const companyInfoFields = companyInfoSchema.keyof()
export type CompanyInfo = z.infer<typeof companyInfoSchema>
