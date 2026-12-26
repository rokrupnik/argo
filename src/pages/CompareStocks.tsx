import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../db'
import { loadPriceSeries } from '../prices'
import MultiChart from '../components/MultiChart'
import { fmtDate, fmtEur, fmtPct } from '../format'
import {
  adjustForSplits,
  annualGrowth,
  fromYearHigh,
  maxDrawdown,
  sampleAt,
  STOCK_PERIODS,
  stockPeriodStart,
  volatility,
  yearlyDividend,
  type StockPeriod,
  type StockStats,
} from '../stocks'

/** barva pripada delnici, ne vrstnemu redu; razločljivost preverjena tudi za barvno slepoto */
const STOCK_COLORS: Record<string, string> = {
  CICG: '#257de0',
  KRKG: '#f47230',
  LKPG: '#00b894',
  NLBR: '#f2a600',
  PETG: '#ee7fac',
  POSR: '#008a17',
  TLSG: '#6a4ce2',
  ZVTG: '#ec4647',
}
const BENCHMARK = 'ICSLO'

const dec1 = new Intl.NumberFormat('sl-SI', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const pct1 = (v: number) => `${dec1.format(v * 100)} %`
const signed1 = (v: number) => (v > 0 ? '+' : '') + pct1(v)

function fmtMoneyShort(v: number): string {
  if (v >= 1e9) return `${dec1.format(v / 1e9)} mrd €`
  if (v >= 1e6) return `${dec1.format(v / 1e6)} mio €`
  return `${Math.round(v / 1e3)} tis. €`
}

type FactorKey = 'growth' | 'annual' | 'drawdown' | 'vol' | 'high' | 'dividend' | 'pe' | 'cap' | 'turnover'

const FACTORS: { key: FactorKey; label: string; fmt: (v: number) => string; asc?: boolean; help: string }[] = [
  { key: 'growth', label: 'Rast', fmt: signed1, help: 'Sprememba cene v izbranem obdobju, brez dividend.' },
  {
    key: 'annual',
    label: 'Na leto',
    fmt: signed1,
    help: 'Povprečna letna rast cene v izbranem obdobju. Prikazana je za obdobja od enega leta naprej.',
  },
  {
    key: 'drawdown',
    label: 'Največji padec',
    fmt: pct1,
    help: 'Koliko bi v izbranem obdobju največ izgubil, če bi kupil na vrhu in prodal na dnu.',
  },
  {
    key: 'vol',
    label: 'Nihajnost',
    fmt: pct1,
    asc: true,
    help: 'Kako močno cena niha (zadnje leto). Višja številka pomeni večje skoke navzgor in navzdol.',
  },
  {
    key: 'high',
    label: 'Od vrha',
    fmt: pct1,
    help: 'Kako daleč je cena od najvišje v zadnjem letu. 0 % pomeni, da je na vrhu.',
  },
  {
    key: 'dividend',
    label: 'Dividenda',
    fmt: pct1,
    help: 'Bruto dividende zadnjega leta glede na današnjo ceno. Prihodnje dividende so lahko drugačne.',
  },
  {
    key: 'pe',
    label: 'P/E',
    fmt: (v) => dec1.format(v),
    asc: true,
    help: 'Koliko evrov plačaš za 1 € letnega dobička podjetja. Nižji pomeni cenejšo delnico glede na dobiček, a ima lahko razlog. Primerjaj predvsem podobna podjetja.',
  },
  { key: 'cap', label: 'Velikost', fmt: fmtMoneyShort, help: 'Tržna vrednost: vse delnice krat današnja cena.' },
  {
    key: 'turnover',
    label: 'Promet/dan',
    fmt: fmtMoneyShort,
    help: 'Povprečni dnevni promet zadnjih treh mesecev. Pri majhnem prometu je težje kupiti ali prodati po želeni ceni.',
  },
]

export default function CompareStocks() {
  const navigate = useNavigate()
  const [period, setPeriod] = useState<StockPeriod>('1Y')
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [scrubIdx, setScrubIdx] = useState<number | null>(null)
  const [sortKey, setSortKey] = useState<FactorKey>('growth')
  const [stats, setStats] = useState<Record<string, StockStats>>({})

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}prices/stats.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : {}))
      .then(setStats)
      .catch(() => {
        // offline brez predpomnilnika — stolpci s temi podatki ostanejo prazni
      })
  }, [])

  const stocks = useLiveQuery(async () => {
    const instruments = (await db.instruments.toArray()).filter((i) => i.isin)
    const prices = await loadPriceSeries(instruments.map((i) => i.ticker))
    return instruments
      .map((i) => ({ ...i, series: adjustForSplits(prices.get(i.ticker)!, i.splits) }))
      .filter((s) => s.series.dates.length > 0)
      .sort((a, b) => Number(a.ticker === BENCHMARK) - Number(b.ticker === BENCHMARK))
  }, [])

  const view = useMemo(() => {
    if (!stocks || stocks.length === 0) return null
    const visible = stocks.filter((s) => !hidden.has(s.ticker))
    const base = visible.length > 0 ? visible : stocks
    // vsi začnejo na isti dan, sicer rasti ne bi bile primerljive
    const youngest = base.reduce((a, b) => (b.series.dates[0] > a.series.dates[0] ? b : a))
    const wanted = stockPeriodStart(period)
    const start = youngest.series.dates[0] > wanted ? youngest.series.dates[0] : wanted
    const dates = [
      start,
      ...[...new Set(base.flatMap((s) => s.series.dates))].filter((d) => d > start).sort(),
    ]
    const rows = stocks.map((s) => {
      const sampled = sampleAt(s.series, dates)
      const first = sampled[0]
      return {
        stock: s,
        color: STOCK_COLORS[s.ticker] ?? (s.ticker === BENCHMARK ? 'var(--text)' : 'var(--muted)'),
        prices: first === null ? null : (sampled as number[]),
        growth: first === null ? null : (sampled as number[]).map((v) => v / first - 1),
      }
    })
    return { dates, rows, limitedBy: start === wanted ? null : youngest }
  }, [stocks, hidden, period])

  const chartSeries = useMemo(
    () =>
      (view?.rows ?? [])
        .filter((r) => r.growth && !hidden.has(r.stock.ticker))
        .map((r) => ({
          key: r.stock.ticker,
          color: r.color,
          dashed: r.stock.ticker === BENCHMARK,
          values: r.growth!,
        })),
    [view, hidden],
  )

  const table = useMemo(() => {
    if (!view) return []
    const { dates } = view
    return view.rows.map(({ stock, color, prices, growth }) => {
      const st = stats[stock.ticker]
      const last = stock.series.closes[stock.series.closes.length - 1]
      const total = growth ? growth[growth.length - 1] : null
      const dividend = st ? yearlyDividend(st.dividends) : null
      const values: Record<FactorKey, number | null> = {
        growth: total,
        annual: total === null ? null : annualGrowth(total, dates[0], dates[dates.length - 1]),
        drawdown: prices ? maxDrawdown(prices) : null,
        vol: volatility(stock.series),
        high: fromYearHigh(stock.series),
        dividend: dividend === null ? null : dividend / last,
        pe: stock.eps ? last / stock.eps.value : null,
        cap: st ? st.shares * last : null,
        turnover: st ? st.turnover : null,
      }
      return { stock, color, last, values }
    })
  }, [view, stats])

  if (!stocks) return null

  const sortFactor = FACTORS.find((f) => f.key === sortKey)!
  const sorted = [...table].sort((a, b) => {
    const x = a.values[sortKey]
    const y = b.values[sortKey]
    if (x === null || y === null) return Number(x === null) - Number(y === null)
    return sortFactor.asc ? x - y : y - x
  })
  const epsYears = [...new Set(stocks.flatMap((s) => (s.eps ? [s.eps.year] : [])))].sort()
  const idx = view ? Math.min(scrubIdx ?? Infinity, view.dates.length - 1) : 0

  function toggle(ticker: string) {
    setScrubIdx(null)
    setHidden((h) => {
      const next = new Set(h)
      if (!next.delete(ticker)) next.add(ticker)
      return next
    })
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="topbar-profile" onClick={() => navigate('/')} title="Nazaj">
          <span className="topbar-emoji">🔍</span>
          <span className="topbar-name">Delnice</span>
          <span className="topbar-switch">⇄</span>
        </button>
      </header>
      <main className="content">
        {!view ? (
          <div className="chart-empty">Cene se še nalagajo …</div>
        ) : (
          <>
            <p className="stock-range">
              Rast cene od {fmtDate(view.dates[0])} do {fmtDate(view.dates[idx])}
            </p>
            {chartSeries.length > 0 ? (
              <MultiChart dates={view.dates} series={chartSeries} onScrub={setScrubIdx} />
            ) : (
              <div className="chart-empty">Izberi vsaj eno delnico.</div>
            )}

            <div className="periods">
              {STOCK_PERIODS.map((p) => (
                <button
                  key={p.key}
                  className={'period' + (period === p.key ? ' active' : '')}
                  onClick={() => {
                    setPeriod(p.key)
                    setScrubIdx(null)
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {view.limitedBy && (
              <p className="muted small stock-note">
                Skupna zgodovina se začne {fmtDate(view.dates[0])}, ker takrat začne {view.limitedBy.ticker}.
                {' '}Za daljšo zgodovino ga skrij.
              </p>
            )}

            <div className="stock-chips">
              {view.rows.map((r) => {
                const off = hidden.has(r.stock.ticker)
                return (
                  <button
                    key={r.stock.ticker}
                    className={'stock-chip' + (off ? ' off' : '')}
                    aria-pressed={!off}
                    onClick={() => toggle(r.stock.ticker)}
                  >
                    <span>
                      <i className="legend-dot" style={{ background: r.color }} /> {r.stock.ticker}
                    </span>
                    <strong>{r.growth ? fmtPct(r.growth[idx]) : '–'}</strong>
                  </button>
                )
              })}
            </div>

            <section className="card">
              <h2>Pregled za nakup</h2>
              <p className="muted small stock-help" aria-live="polite">
                <strong>{sortFactor.label}:</strong> {sortFactor.help}
              </p>
              <div className="stock-table-wrap" tabIndex={0} role="region" aria-label="Pregled delnic">
                <table className="stock-table">
                  <thead>
                    <tr>
                      <th scope="col">Delnica</th>
                      {FACTORS.map((f) => (
                        <th
                          key={f.key}
                          scope="col"
                          aria-sort={sortKey === f.key ? (f.asc ? 'ascending' : 'descending') : undefined}
                        >
                          <button className={sortKey === f.key ? 'active' : ''} onClick={() => setSortKey(f.key)}>
                            {f.label}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map(({ stock, color, last, values }) => (
                      <tr key={stock.ticker}>
                        <th scope="row">
                          <span>
                            <i className="legend-dot" style={{ background: color }} /> {stock.ticker}
                          </span>
                          <small>{stock.ticker === BENCHMARK ? 'SBITOP sklad' : stock.name}</small>
                          <small>{fmtEur(last)}</small>
                        </th>
                        {FACTORS.map((f) => {
                          const v = values[f.key]
                          return (
                            <td key={f.key} className={sortKey === f.key ? 'active' : ''}>
                              {v === null ? '–' : f.fmt(v)}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted small">
                Tapni naslov stolpca za razlago in razvrstitev; tabelo lahko povlečeš vstran.
              </p>
              <p className="muted small">
                {epsYears.length > 0 && `P/E upošteva dobiček za leto ${epsYears.join(', ')}. `}
                ICSLO je sklad, ki sledi indeksu SBITOP in dividende sproti vlaga nazaj, zato njegova rast
                vključuje dividende, rast delnic pa ne. Pretekla rast ne napoveduje prihodnje.
              </p>
            </section>
          </>
        )}
      </main>
    </div>
  )
}
