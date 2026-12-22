// Povleče zgodovino dnevnih cen z Ljubljanske borze (rest.ljse.si) za vse
// instrumente iz public/instruments.json in jih zapiše v public/prices/{ticker}.json.
// Poganja ga GitHub Action vsak trgovalni dan; lahko ga poženeš tudi ročno: node scripts/fetch-prices.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const UA = { 'User-Agent': 'Mozilla/5.0 (argo family portfolio tracker)' }
// borza zavrne (HTTP 400) datume pred 2018-01-01
const HISTORY_FROM = '2018-01-01'
const ATTEMPTS = 3
// nekateri GitHub strežniki borze občasno ne dosežejo; naslednji zagon povleče celo
// zgodovino, zato je napaka (in mail) šele, ko cene niso osvežene več kot toliko dni
const MAX_STALE_DAYS = 5

class UnreachableError extends Error {}

/** dni od zadnje uspešne osvežitve; Infinity, če datoteke s cenami še ni */
function staleDays(ticker) {
  try {
    const { updated } = JSON.parse(readFileSync(`public/prices/${ticker}.json`, 'utf8'))
    const days = (Date.now() - Date.parse(updated)) / 86_400_000
    return Number.isNaN(days) ? Infinity : days
  } catch {
    return Infinity
  }
}

/** fetch s časovno omejitvijo in ponovitvami ob prehodnih napakah (mreža, 5xx, 429) */
async function fetchRetry(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30_000) })
      if ((res.status < 500 && res.status !== 429) || attempt === ATTEMPTS) return res
    } catch (err) {
      if (attempt === ATTEMPTS) throw new UnreachableError(`${err.message} (${err.cause?.code ?? err.name})`)
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 10_000))
  }
}

// znan žeton kot rezerva; stran vrednostnega papirja vsebuje svežega
const FALLBACK_REST = 'https://rest.ljse.si/web/Bvt9fe2peQ7pwpyYqODM/'

async function getRestBase(firstIsin) {
  try {
    const res = await fetchRetry(`https://ljse.si/en/papir-311/310?isin=${firstIsin}`)
    const html = await res.text()
    const m = html.match(/https:\/\/rest\.ljse\.si\/web\/[A-Za-z0-9]+\//)
    if (m) return m[0]
  } catch {
    // nadaljujemo z rezervo
  }
  console.warn('REST žetona ni v HTML-ju, uporabim znanega')
  return FALLBACK_REST
}

function today() {
  return new Date().toISOString().slice(0, 10)
}

async function fetchHistory(restBase, inst) {
  const url = `${restBase}security-history/${inst.mic}/${inst.isin}/${HISTORY_FROM}/${today()}/json`
  const res = await fetchRetry(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const data = await res.json()
  if (!Array.isArray(data.history)) throw new Error('nepričakovan odgovor')
  const prices = data.history
    // posli s svežnji (BLOCK) so dogovorjeni zunaj knjige in niso zaključna cena dneva
    .filter((r) => r.trading_model_id !== 'BLOCK')
    .map((r) => ({ date: r.date, close: parseFloat(r.last_price) }))
    .filter((p) => p.date && isFinite(p.close) && p.close > 0)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
  return prices
}

const instruments = JSON.parse(readFileSync('public/instruments.json', 'utf8'))
mkdirSync('public/prices', { recursive: true })
const restBase = await getRestBase(instruments.find((i) => i.isin)?.isin ?? '')
console.log('REST base:', restBase)

let failures = 0
let unreachable = null
for (const inst of instruments) {
  if (!inst.mic || !inst.isin) {
    console.log(`${inst.ticker}: preskočen (ni mic/isin — cene se vnašajo ročno)`)
    continue
  }
  try {
    if (unreachable) throw unreachable // ne čakamo znova pri vsakem instrumentu
    const prices = await fetchHistory(restBase, inst)
    if (prices.length === 0) throw new Error('prazna zgodovina cen')
    const out = { ticker: inst.ticker, updated: new Date().toISOString(), prices }
    writeFileSync(`public/prices/${inst.ticker}.json`, JSON.stringify(out))
    console.log(`${inst.ticker}: ${prices.length} cen, zadnja ${prices.at(-1)?.date} = ${prices.at(-1)?.close}`)
  } catch (err) {
    if (err instanceof UnreachableError) unreachable = err
    const days = staleDays(inst.ticker)
    if (days > MAX_STALE_DAYS) {
      failures++
      console.error(`${inst.ticker}: NAPAKA — ${err.message}`)
    } else {
      console.warn(`${inst.ticker}: ni osvežen, ostanejo cene izpred ${days.toFixed(1)} dni — ${err.message}`)
    }
  }
}
if (failures > 0) process.exit(1)
