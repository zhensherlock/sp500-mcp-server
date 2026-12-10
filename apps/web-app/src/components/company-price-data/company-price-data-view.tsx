import { Alert, AlertDescription, AlertTitle } from '@workspace/ui/components/alert'
import { Spinner } from '@workspace/ui/components/spinner'
import { ToggleGroup, ToggleGroupItem } from '@workspace/ui/components/toggle-group'
import { cn } from '@workspace/ui/lib/utils'

import type { CompanyPriceDataRow, CompanyPriceDataResult, RequestCompanyPrices } from './types'
import { useCompanyPriceRange } from './use-company-price-range'
import { formatDate, formatPrice, formatVolume } from './utils'

type CompanyPriceDataViewProps = {
  result: CompanyPriceDataResult
  requestPrices?: RequestCompanyPrices
}

export function CompanyPriceDataView({ result: initialResult, requestPrices }: CompanyPriceDataViewProps) {
  const { error, pendingRange, result, selectedRange, selectRange } = useCompanyPriceRange(initialResult, requestPrices)
  const isLoading = pendingRange !== null
  const sortedPrices = [...result.prices].sort((a, b) => a.trade_date.localeCompare(b.trade_date))
  const latestPrice = result.prices[0]
  const previousPrice = result.prices[1]
  const latestChange = latestPrice && previousPrice ? latestPrice.close - previousPrice.close : undefined
  const latestChangePercent =
    latestChange !== undefined && previousPrice?.close ? latestChange / previousPrice.close : undefined

  return (
    <main className="min-h-screen bg-background p-8 font-sans">
      <div className="mx-auto max-w-6xl">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-medium uppercase tracking-wide text-muted-foreground">Daily OHLCV</p>
            <h1 className="mt-1 text-2xl font-semibold text-foreground">{result.symbol}</h1>
          </div>
          <div className="grid gap-2 text-right sm:grid-cols-2 sm:text-left">
            <MetricLabel label="Latest close" value={latestPrice ? `$${formatPrice(latestPrice.close)}` : '-'} />
            <MetricLabel
              label="Daily move"
              tone={latestChange === undefined ? 'neutral' : latestChange >= 0 ? 'positive' : 'negative'}
              value={
                latestChange !== undefined && latestChangePercent !== undefined
                  ? `${latestChange >= 0 ? '+' : ''}${formatPrice(latestChange)} (${formatPercent(latestChangePercent)})`
                  : '-'
              }
            />
          </div>
        </header>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <ToggleGroup
            aria-label="Price date range"
            disabled={!requestPrices || isLoading}
            onValueChange={value => {
              if (value === 'month' || value === 'year') {
                void selectRange(value)
              }
            }}
            type="single"
            value={pendingRange ?? selectedRange ?? ''}
            variant="outline"
          >
            <ToggleGroupItem value="month">Past month</ToggleGroupItem>
            <ToggleGroupItem value="year">Past year</ToggleGroupItem>
          </ToggleGroup>
          <p aria-live="polite" className="flex min-h-5 items-center gap-2 text-sm text-muted-foreground" role="status">
            {isLoading ? (
              <>
                <Spinner aria-hidden="true" role="presentation" />
                Loading prices for the past {pendingRange === 'month' ? 'month' : 'year'}…
              </>
            ) : null}
          </p>
        </div>

        {error ? (
          <Alert className="mb-4" variant="destructive">
            <AlertTitle>Could not update prices</AlertTitle>
            <AlertDescription>{error} Showing previous data. Select a date range to retry.</AlertDescription>
          </Alert>
        ) : null}

        <div aria-busy={isLoading} className={isLoading ? 'opacity-50' : undefined}>
          <PriceChart prices={sortedPrices} />

          <section className="overflow-hidden rounded-lg border border-border bg-background">
            <div className="overflow-x-auto">
              <table className="w-full min-w-184 border-collapse text-sm">
                <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 text-right font-semibold">Open</th>
                    <th className="px-4 py-3 text-right font-semibold">High</th>
                    <th className="px-4 py-3 text-right font-semibold">Low</th>
                    <th className="px-4 py-3 text-right font-semibold">Close</th>
                    <th className="px-4 py-3 text-right font-semibold">Volume</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground">
                  {result.prices.map(price => (
                    <PriceRow key={`${result.symbol}-${price.trade_date}`} price={price} />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </main>
  )
}

function MetricLabel({
  label,
  tone = 'neutral',
  value,
}: {
  label: string
  tone?: 'negative' | 'neutral' | 'positive'
  value: string
}) {
  const toneClassName =
    tone === 'positive' ? 'text-positive' : tone === 'negative' ? 'text-negative' : 'text-foreground'

  return (
    <div className="rounded-lg border border-border bg-muted px-3 py-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1 whitespace-nowrap text-sm font-semibold tabular-nums', toneClassName)}>{value}</p>
    </div>
  )
}

function PriceChart({ prices }: { prices: CompanyPriceDataRow[] }) {
  if (!prices.length) {
    return null
  }

  const width = 960
  const priceHeight = 300
  const volumeHeight = 86
  const gap = 20
  const height = priceHeight + volumeHeight + gap
  const padding = { bottom: 20, left: 20, right: 64, top: 24 }
  const chartWidth = width - padding.left - padding.right
  const priceBottom = padding.top + priceHeight
  const volumeBottom = height - padding.bottom
  const priceValues = prices.flatMap(price => [price.open, price.high, price.low, price.close])
  const minPrice = Math.min(...priceValues)
  const maxPrice = Math.max(...priceValues)
  const priceRange = maxPrice - minPrice || Math.max(maxPrice, 1) * 0.02
  const paddedMinPrice = minPrice - priceRange * 0.06
  const paddedMaxPrice = maxPrice + priceRange * 0.06
  const paddedPriceRange = paddedMaxPrice - paddedMinPrice
  const maxVolume = Math.max(...prices.map(price => price.volume), 1)
  const step = chartWidth / Math.max(prices.length - 1, 1)
  const candleWidth = Math.max(3, Math.min(12, step * 0.58))
  const yForPrice = (value: number) => priceBottom - ((value - paddedMinPrice) / paddedPriceRange) * priceHeight
  const xForIndex = (index: number) => padding.left + step * index
  const priceTicks = getPriceTicks(paddedMinPrice, paddedMaxPrice)
  const dateTicks = getDateTicks(prices)

  return (
    <section className="mb-6 rounded-lg border border-border bg-background p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Candlestick Chart</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatDate(prices[0].trade_date)} to {formatDate(prices.at(-1)?.trade_date ?? prices[0].trade_date)}
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs font-medium text-muted-foreground">
          <LegendSwatch className="bg-positive" label="Up" />
          <LegendSwatch className="bg-negative" label="Down" />
          <LegendSwatch className="bg-muted-foreground" label="Volume" />
        </div>
      </div>

      <div className="overflow-x-auto">
        <svg
          aria-label={`${prices.length} daily candlesticks with volume`}
          className="block h-auto min-w-[44rem] text-muted-foreground"
          role="img"
          viewBox={`0 0 ${width} ${height}`}
        >
          <rect fill="var(--background)" height={height} width={width} x={0} y={0} />

          {priceTicks.map(tick => {
            const y = yForPrice(tick)

            return (
              <g key={tick}>
                <line
                  stroke="var(--border)"
                  strokeWidth="1"
                  x1={padding.left}
                  x2={width - padding.right}
                  y1={y}
                  y2={y}
                />
                <text fill="currentColor" fontSize="12" textAnchor="start" x={width - padding.right + 10} y={y + 4}>
                  {formatPrice(tick)}
                </text>
              </g>
            )
          })}

          <line
            stroke="var(--border)"
            strokeWidth="1"
            x1={padding.left}
            x2={width - padding.right}
            y1={priceBottom}
            y2={priceBottom}
          />
          <line
            stroke="var(--border)"
            strokeWidth="1"
            x1={padding.left}
            x2={width - padding.right}
            y1={volumeBottom}
            y2={volumeBottom}
          />

          {prices.map((price, index) => {
            const x = xForIndex(index)
            const isUp = price.close >= price.open
            const color = isUp ? 'var(--positive)' : 'var(--negative)'
            const wickHigh = Math.max(price.high, price.open, price.close)
            const wickLow = Math.min(price.low, price.open, price.close)
            const yHigh = yForPrice(wickHigh)
            const yLow = yForPrice(wickLow)
            const yOpen = yForPrice(price.open)
            const yClose = yForPrice(price.close)
            const bodyY = Math.min(yOpen, yClose)
            const bodyHeight = Math.max(Math.abs(yClose - yOpen), 1.5)
            const volumeBarHeight = (price.volume / maxVolume) * volumeHeight

            return (
              <g key={price.trade_date}>
                <line stroke={color} strokeLinecap="round" strokeWidth="1.5" x1={x} x2={x} y1={yHigh} y2={yLow} />
                <rect fill={color} height={bodyHeight} rx="1.5" width={candleWidth} x={x - candleWidth / 2} y={bodyY} />
                <rect
                  fill={isUp ? 'var(--positive-volume)' : 'var(--negative-volume)'}
                  height={volumeBarHeight}
                  width={Math.max(1.5, candleWidth * 0.78)}
                  x={x - Math.max(1.5, candleWidth * 0.78) / 2}
                  y={volumeBottom - volumeBarHeight}
                />
              </g>
            )
          })}

          {dateTicks.map(({ index, label }) => {
            const x = xForIndex(index)

            return (
              <g key={`${index}-${label}`}>
                <line stroke="var(--border)" strokeWidth="1" x1={x} x2={x} y1={priceBottom} y2={volumeBottom} />
                <text fill="currentColor" fontSize="12" textAnchor="middle" x={x} y={height - 4}>
                  {label}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </section>
  )
}

function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('size-2.5 rounded-sm', className)} />
      {label}
    </span>
  )
}

function PriceRow({ price }: { price: CompanyPriceDataRow }) {
  return (
    <tr>
      <td className="whitespace-nowrap px-4 py-3 font-medium text-foreground">{formatDate(price.trade_date)}</td>
      <td className="px-4 py-3 text-right tabular-nums">{formatPrice(price.open)}</td>
      <td className="px-4 py-3 text-right tabular-nums">{formatPrice(price.high)}</td>
      <td className="px-4 py-3 text-right tabular-nums">{formatPrice(price.low)}</td>
      <td className="px-4 py-3 text-right tabular-nums">{formatPrice(price.close)}</td>
      <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">{formatVolume(price.volume)}</td>
    </tr>
  )
}

function getPriceTicks(min: number, max: number) {
  const segments = 4
  const step = (max - min) / segments

  return Array.from({ length: segments + 1 }, (_, index) => max - step * index)
}

function getDateTicks(prices: CompanyPriceDataRow[]) {
  const tickCount = Math.min(5, prices.length)
  const includeYear = new Set(prices.map(price => price.trade_date.slice(0, 4))).size > 1

  if (tickCount <= 1) {
    return [{ index: 0, label: getShortDateLabel(prices[0].trade_date, includeYear) }]
  }

  return Array.from({ length: tickCount }, (_, tickIndex) => {
    const index = Math.round((tickIndex / (tickCount - 1)) * (prices.length - 1))

    return {
      index,
      label: getShortDateLabel(prices[index].trade_date, includeYear),
    }
  })
}

function getShortDateLabel(value: string, includeYear: boolean) {
  const date = new Date(`${value}T00:00:00Z`)

  if (Number.isNaN(date.getTime())) {
    return value
  }

  return new Intl.DateTimeFormat('en', {
    day: includeYear ? undefined : '2-digit',
    month: 'short',
    timeZone: 'UTC',
    year: includeYear ? 'numeric' : undefined,
  }).format(date)
}

function formatPercent(value: number) {
  return new Intl.NumberFormat('en', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
    style: 'percent',
  }).format(value)
}
