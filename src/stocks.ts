import type { Instrument } from './db'
import type { PriceSeries } from './prices'
import { todayISO } from './format'

/** iz public/prices/stats.json, ki ga dnevno zapiše scripts/fetch-prices.mjs */
export interface StockStats {
  shares: number
  /** povprečni dnevni promet v EUR, zadnji 3 meseci */
  turnover: number
  dividends: { ex: string; amount: number }[]
}

export type StockPeriod = '1M' | '3M' | 'YTD' | '1Y' | '3Y' | '5Y' | 'ALL'

export const STOCK_PERIODS: { key: StockPeriod; label: string }[] = [
  { key: '1M', label: '1M' },
  { key: '3M', label: '3M' },
  { key: 'YTD', label: 'YTD' },
  { key: '1Y', label: '1L' },
  { key: '3Y', label: '3L' },
  { key: '5Y', label: '5L' },
  { key: 'ALL', label: 'Vse' },
]

const DAY = 86_400_000

function monthsAgo(months: number): string {
  const [y, m, d] = todayISO().split('-').map(Number)
  // zadnji dan v mesecu: 31. 3. minus 1 mesec je 28. 2., ne 3. 3.
  const lastDay = new Date(Date.UTC(y, m - months, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10)
}

export function stockPeriodStart(period: StockPeriod): string {
  switch (period) {
    case '1M':
      return monthsAgo(1)
    case '3M':
      return monthsAgo(3)
    case 'YTD':
      return `${Number(todayISO().slice(0, 4)) - 1}-12-31`
    case '1Y':
      return monthsAgo(12)
    case '3Y':
      return monthsAgo(36)
    case '5Y':
      return monthsAgo(60)
    case 'ALL':
      return '0000-01-01'
  }
}

/** cene pred delitvijo delnic preračuna na današnje delnice */
export function adjustForSplits(series: PriceSeries, splits: Instrument['splits']): PriceSeries {
  if (!splits?.length) return series
  return {
    dates: series.dates,
    closes: series.closes.map((c, i) =>
      splits.reduce((v, s) => (series.dates[i] < s.date ? v / s.ratio : v), c),
    ),
  }
}

/** cene na dane (naraščajoče) datume; med trgovanji velja zadnja znana */
export function sampleAt(series: PriceSeries, dates: string[]): (number | null)[] {
  let j = -1
  return dates.map((d) => {
    while (j + 1 < series.dates.length && series.dates[j + 1] <= d) j++
    return j >= 0 ? series.closes[j] : null
  })
}

/** največji padec od vrha do dna (negativen delež) */
export function maxDrawdown(values: number[]): number {
  let peak = -Infinity
  let worst = 0
  for (const v of values) {
    peak = Math.max(peak, v)
    worst = Math.min(worst, v / peak - 1)
  }
  return worst
}

/** letna rast; za obdobja, krajša od leta, ni smiselna */
export function annualGrowth(growth: number, from: string, to: string): number | null {
  const years = (Date.parse(to) - Date.parse(from)) / (365.25 * DAY)
  return years < 0.99 ? null : (1 + growth) ** (1 / years) - 1
}

/** letna nihajnost iz tedenskih donosov zadnjega leta (tedenskih, ker se vsi ne trgujejo vsak dan) */
export function volatility(series: PriceSeries): number | null {
  const end = Date.parse(todayISO())
  const weeks = Array.from({ length: 53 }, (_, i) =>
    new Date(end - (52 - i) * 7 * DAY).toISOString().slice(0, 10),
  )
  const p = sampleAt(series, weeks)
  if (p[0] === null) return null
  const r = p.slice(1).map((v, i) => Math.log(v! / p[i]!))
  const mean = r.reduce((a, b) => a + b, 0) / r.length
  return Math.sqrt((r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1)) * 52)
}

/** odmik zadnje cene od najvišje v zadnjem letu */
export function fromYearHigh(series: PriceSeries): number | null {
  const since = monthsAgo(12)
  const closes = series.closes.filter((_, i) => series.dates[i] >= since)
  if (closes.length === 0) return null
  return closes[closes.length - 1] / Math.max(...closes) - 1
}

/**
 * Dividende enega leta: zadnja in vse v 350 dneh pred njo. Okno je krajše od leta,
 * da se ob nekoliko zgodnejšem izplačilu ista dividenda ne šteje dvakrat.
 */
export function yearlyDividend(dividends: StockStats['dividends']): number | null {
  const today = todayISO()
  const paid = dividends.filter((d) => d.ex <= today)
  const last = paid.reduce((a, d) => (d.ex > a ? d.ex : a), '')
  if (!last || Date.parse(today) - Date.parse(last) > 450 * DAY) return null
  return paid
    .filter((d) => Date.parse(last) - Date.parse(d.ex) < 350 * DAY)
    .reduce((s, d) => s + d.amount, 0)
}
