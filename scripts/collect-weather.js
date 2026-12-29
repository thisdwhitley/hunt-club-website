#!/usr/bin/env node
// Collects daily weather, catching up on any recent days that were missed.
// Run by .github/workflows/daily-weather-collection.yml.
//
// Usage:
//   node scripts/collect-weather.js --end 2026-12-27 [--lookback 14]   # missing days in the window ending on --end
//   node scripts/collect-weather.js --date 2026-12-13                  # one day only
//
// Why a window: GitHub can start scheduled runs many hours late. A run delayed past midnight sees a
// different "yesterday", which used to skip a day for good (2026-11-30, 2026-12-09, 2026-12-13).
//
// - Days that already have a snapshot are skipped and cost no Visual Crossing records.
// - Each missing day costs 24 records (free tier: 1000/day), so keep a large --lookback in mind.
// - Oldest first, because pressure_change_24h compares against the previous day's snapshot.
// - A failed day doesn't stop the others, but the run exits 1 so it shows up in GitHub.

const DEFAULT_LOOKBACK = 14
const MAX_LOOKBACK = 366

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') &&
  !isNaN(new Date(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s

/** The `count` dates ending on `end` (inclusive), oldest first. */
function datesEndingOn(end, count) {
  const dates = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(`${end}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() - i)
    dates.push(d.toISOString().slice(0, 10))
  }
  return dates
}

function parseArgs(argv) {
  const value = name => { const i = argv.indexOf(name); return i > -1 ? argv[i + 1] : undefined }
  const date = value('--date')
  const end = value('--end')
  const lookback = Number(value('--lookback') || DEFAULT_LOOKBACK)

  if (date !== undefined) {
    if (!isDate(date)) throw new Error(`--date must be a real date as YYYY-MM-DD, got "${date}"`)
    return [date]
  }
  if (!isDate(end)) throw new Error(`--end must be a real date as YYYY-MM-DD, got "${end}"`)
  if (!Number.isInteger(lookback) || lookback < 1 || lookback > MAX_LOOKBACK) {
    throw new Error(`--lookback must be a whole number from 1 to ${MAX_LOOKBACK}`)
  }
  return datesEndingOn(end, lookback)
}

/** Collects whichever of `dates` (oldest first) have no snapshot. Returns { missing, failed }. */
async function collectMissing(service, dates) {
  const { data, error } = await service.supabase
    .from('daily_weather_snapshots')
    .select('date')
    .gte('date', dates[0])
    .lte('date', dates[dates.length - 1])
  if (error) throw new Error(`Could not read existing snapshots: ${error.message}`)

  const have = new Set(data.map(row => row.date))
  const missing = dates.filter(d => !have.has(d))
  console.log(`Checked ${dates[0]} to ${dates[dates.length - 1]}: ${missing.length} missing${missing.length ? ` (${missing.join(', ')})` : ''}`)

  const failed = []
  for (const date of missing) {
    const result = await service.collectDailyWeather(date)
    if (!result.success) failed.push(date)
  }
  console.log(`Collected ${missing.length - failed.length} of ${missing.length} missing days`)
  if (failed.length) console.error(`Failed: ${failed.join(', ')}`)
  return { missing, failed }
}

async function main() {
  const dates = parseArgs(process.argv.slice(2))
  const { WeatherCollectionService } = require('../src/lib/weather/weather-service.js')
  const { failed } = await collectMissing(new WeatherCollectionService(), dates)
  if (failed.length) process.exit(1)
}

if (require.main === module) {
  main().catch(err => { console.error('FAILED:', err.message); process.exit(1) })
}

module.exports = { parseArgs, collectMissing }
