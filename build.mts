import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

type Candidate = { name: string | null, percentage: number, columnLabel?: string, coversCandidates?: string[] }
type Poll = {
  id: string
  round: 1 | 2
  population: 'national' | 'subgroup'
  pollster: string
  dates: { start: string, end: string }
  candidates: Candidate[]
  isResult: boolean
  daysBeforeVote?: number
  reliabilityScore?: number | null
  reliabilityScoreMissingReason?: string
}
type Round = { date: string, candidates: Array<{ name: string, votes: number, percentageOfValid: number }> }
type Row = { poll: Poll, path: string }

const root = import.meta.dirname
const upcomingVoteDates: Record<string, [string, string]> = { 2027: ['2027-04-11', '2027-04-25'] }
const majorCandidatePercentage = 5
const mainCandidateCount = 4
const bestScoreColor = '#44F482'
const worstScoreColor = '#F14115'

// Every pair stays distinct under protanopia, deuteranopia and tritanopia (OKLab distance above 15).
const electionColors: Record<string, string> = {
  1974: '#66007f',
  1981: '#0000e5',
  1988: '#990000',
  1995: '#ff1900',
  2002: '#000000',
  2007: '#ffb200',
  2012: '#b26699',
  2017: '#337fff',
  2022: '#66ccff'
}

// Every pair stays distinct under the same three deficiencies (distance above 8), the first ones the most.
const candidateColors = ['#7f4c99', '#000000', '#b2cc4c', '#e53319', '#0000ff', '#66ccff', '#b27fb2', '#7f004c', '#ff99b2', '#b20000', '#6600b2', '#007f66', '#9999ff', '#e57f00', '#33b266', '#cc33cc', '#33337f', '#9966ff']
const upcomingCandidateMinimumShare = 0.1

function daysBetween (start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000)
}

function lastDay (date: string): string {
  if (date.length === 10) return date
  const [year, month] = date.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

function isOthers ({ columnLabel }: Candidate): boolean {
  return /^(autres|others|vote blanc)/i.test(columnLabel ?? '')
}

function score (poll: Poll, round: Round): { score: number } | { reason: string } {
  const results = new Map(round.candidates.map(({ name, percentageOfValid }) => [name, percentageOfValid]))
  const pairs: Array<{ estimate: number, result: number }> = []
  for (const candidate of poll.candidates) {
    if (isOthers(candidate)) continue
    const names = candidate.coversCandidates ?? [candidate.name ?? '']
    const isRunning = names.every(name => results.has(name))
    if (!isRunning && candidate.percentage >= majorCandidatePercentage) return { reason: 'hypothetical line-up' }
    const result = names.reduce((sum, name) => sum + (results.get(name) ?? 0), 0)
    pairs.push({ estimate: candidate.percentage, result })
    names.forEach(name => results.delete(name))
  }
  for (const result of results.values()) {
    if (result >= majorCandidatePercentage) return { reason: 'hypothetical line-up' }
    pairs.push({ estimate: 0, result })
  }
  const weights = pairs.map(({ estimate, result }) => (estimate + result) / 2)
  const weightedGaps = pairs.map(({ estimate, result }, index) => Math.abs(estimate - result) * (weights[index] ?? 0))
  const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)
  return { score: Math.round(sum(weightedGaps) / sum(weights) * 100) / 100 }
}

function identity ({ pollster, round, dates, population, candidates }: Poll): string {
  const pollsterKey = pollster.toLowerCase().replace(/[^a-z]/g, '').replace(/^(tns|louis|kantartns|kantar)(?=.)/, '').slice(0, 4)
  const shares = candidates
    .filter(({ percentage }) => percentage >= majorCandidatePercentage)
    .map(({ name, percentage }) => `${name}:${percentage}`)
    .sort()
  return [pollsterKey, round, dates.end, population, ...shares].join('|')
}

function range (end: number, step: number): number[] {
  return Array.from({ length: Math.floor(end / step) + 1 }, (_, index) => index * step)
}

function escapeHtml (text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
}

function formatPercentage (value: number): string {
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`
}

function formatBound (value: number): string {
  return value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })
}

function formatDates ({ start, end }: Poll['dates']): string {
  if (end.length < 10) return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(end))
  const format = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' })
  return start.length < 10 ? format.format(new Date(end)) : format.formatRange(new Date(start), new Date(end))
}

function drawResults (title: string, round: Round | undefined): string {
  if (round === undefined) return `<p>${title} : pas encore voté</p>`
  const fullWidth = 800
  const labelWidth = 300
  const rowHeight = 20
  const candidates = [...round.candidates].sort((a, b) => b.votes - a.votes)
  const width = fullWidth + labelWidth
  const height = candidates.length * rowHeight
  return [
    `<p>${title}</p>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="monospace" font-size="12">`,
    ...candidates.map(({ name, percentageOfValid }, index) => {
      const barWidth = Math.round(percentageOfValid / 100 * fullWidth * 10) / 10
      const label = `${percentageOfValid.toFixed(2).replace('.', ',')} % ${escapeHtml(name)}`
      return `<rect y="${index * rowHeight + 2}" width="${barWidth}" height="${rowHeight - 4}" fill="black"/><text x="${barWidth + 6}" y="${index * rowHeight + 14}">${label}</text>`
    }),
    '</svg>'
  ].join('\n')
}

function drawScoreCell (poll: Poll, worstScore: number): string {
  if (typeof poll.reliabilityScore !== 'number') return '<td>–</td>'
  const worstShare = Math.round(poll.reliabilityScore / worstScore * 1000) / 10
  const color = `color-mix(in oklch, ${worstScoreColor} ${worstShare}%, ${bestScoreColor})`
  return `<td style="background: ${color}">${poll.reliabilityScore.toFixed(2).replace('.', ',')}</td>`
}

function mainCandidates (round: Round): Round['candidates'] {
  return [...round.candidates].sort((a, b) => b.votes - a.votes).slice(0, mainCandidateCount)
}

function describeEstimate (poll: Poll, name: string): string {
  const candidate = poll.candidates.find(({ name: ownName, coversCandidates }) => (coversCandidates ?? [ownName]).includes(name))
  if (candidate === undefined) return '–'
  const others = (candidate.coversCandidates ?? []).filter(covered => covered !== name)
  const suffix = others.length > 0 ? ` (avec ${others.join(', ')})` : ''
  return formatPercentage(candidate.percentage) + suffix
}

function drawLegend (items: Array<{ name: string, color: string }>, left: number, right: number, top: number): { svg: string, bottom: number } {
  const rowHeight = 24
  let x = left
  let y = top
  const reserve = (text: string): void => {
    const width = 30 + text.length * 7.3
    if (x + width > right) {
      x = left
      y += rowHeight
    }
  }
  const lines: string[] = []
  for (const { name, color } of items) {
    reserve(name)
    const width = 30 + name.length * 7.3
    lines.push(`<g data-legend="${escapeHtml(name)}" role="button" tabindex="0" aria-pressed="true" cursor="pointer"><rect x="${x - 5}" y="${y - 12}" width="${width}" height="${rowHeight}" fill="transparent"/><circle cx="${x + 5}" cy="${y}" r="5" fill="${color}"/><text x="${x + 15}" y="${y + 4}">${escapeHtml(name)}</text></g>`)
    x += width + 5
  }
  reserve('Tout afficher')
  lines.push(`<text data-toggle-all="" role="button" tabindex="0" cursor="pointer" text-decoration="underline" x="${x}" y="${y + 4}">Tout masquer</text>`)
  return { svg: lines.join('\n'), bottom: y + rowHeight / 2 }
}

// Splits the poll's score between its candidates along the curve of the sampling error, sqrt(p * (100 - p)).
// The margins, averaged with each candidate's level as weight, give the score back.
function marginOfError (poll: Poll, percentage: number): number | null {
  if (typeof poll.reliabilityScore !== 'number') return null
  const spread = (value: number): number => Math.sqrt(value * (100 - value))
  const levels = poll.candidates.filter(candidate => !isOthers(candidate)).map(({ percentage }) => percentage)
  const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)
  const averageSpread = sum(levels.map(level => level * spread(level))) / sum(levels)
  return poll.reliabilityScore * spread(percentage) / averageSpread
}

function listChartCandidates (polls: Poll[], round: Round | undefined): string[] {
  if (round !== undefined) return [...round.candidates].sort((a, b) => b.votes - a.votes).map(({ name }) => name)
  const levels = new Map<string, number[]>()
  for (const { name, percentage } of polls.flatMap(({ candidates }) => candidates)) {
    if (name !== null) levels.set(name, [...(levels.get(name) ?? []), percentage])
  }
  const average = (values: number[]): number => values.reduce((total, value) => total + value, 0) / values.length
  return [...levels]
    .filter(([, values]) => values.length >= polls.length * upcomingCandidateMinimumShare)
    .sort(([, a], [, b]) => average(b) - average(a))
    .map(([name]) => name)
}

function drawCandidatesChart (year: string, rows: Row[], round: Round | undefined): string {
  const polls = rows.map(({ poll }) => poll).filter(poll => poll.round === 1)
  const series = listChartCandidates(polls, round).map((name, index) => {
    const color = candidateColors[index]
    if (color === undefined) throw new Error(`Not enough colors for the candidates of ${year}`)
    const points = polls.flatMap((poll, pollIndex) => poll.candidates
      .filter(candidate => candidate.name === name && candidate.coversCandidates === undefined)
      .map(({ percentage }) => {
        const margin = marginOfError(poll, percentage)
        const bounds = margin === null ? null : { low: Math.max(0, percentage - margin), high: Math.min(100, percentage + margin) }
        return { pollIndex, days: poll.daysBeforeVote ?? 0, percentage, bounds }
      }))
    return { name, color, points, result: round?.candidates.find(candidate => candidate.name === name)?.percentageOfValid }
  }).filter(({ points }) => points.length > 0)
  const width = 1200
  const margin = { right: 20, bottom: 50, left: 50 }
  const legend = drawLegend(series, margin.left, width - margin.right, 38)
  const top = legend.bottom + 10
  const plotHeight = 450
  const height = top + plotHeight + margin.bottom
  const points = series.flatMap(({ points }) => points)
  const maxDays = Math.max(...points.map(({ days }) => days))
  const maxPercentage = Math.ceil(Math.max(...points.map(({ percentage, bounds }) => bounds?.high ?? percentage)) / 10) * 10
  const x = (days: number): number => Math.round((width - margin.right - days / maxDays * (width - margin.left - margin.right)) * 10) / 10
  const y = (value: number): number => Math.round((top + plotHeight - value / maxPercentage * plotHeight) * 10) / 10
  const tickStep = [7, 365 / 12, 365 / 4, 365 / 2].find(step => maxDays / step <= 12) ?? 365
  const pollDetails = polls.map(poll => [formatDates(poll.dates), poll.pollster, poll.reliabilityScore?.toFixed(2).replace('.', ',') ?? null])
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" data-chart="candidates" data-polls="${escapeHtml(JSON.stringify(pollDetails))}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="monospace" font-size="12" role="group" aria-label="${year}, 1er tour : candidats selon les sondages et le nombre de jours avant le vote">`,
    `<text x="${margin.left}" y="18" font-size="16" font-weight="bold">Sondages du 1er tour</text>`,
    legend.svg,
    ...range(maxPercentage, 10).map(value => `<line x1="${margin.left}" x2="${width - margin.right}" y1="${y(value)}" y2="${y(value)}" stroke="#ddd"/><text x="${margin.left - 8}" y="${y(value) + 4}" text-anchor="end">${value} %</text>`),
    ...range(maxDays, tickStep).map(Math.round).map(days => `<line x1="${x(days)}" x2="${x(days)}" y1="${top + plotHeight}" y2="${top + plotHeight + 5}" stroke="#666"/><text x="${x(days)}" y="${top + plotHeight + 18}" text-anchor="middle">${days === 0 ? 0 : -days}</text>`),
    `<text x="${(margin.left + width - margin.right) / 2}" y="${height - 10}" text-anchor="middle">Jours avant le vote</text>`,
    ...series.map(({ name, color, points }) => {
      const lines = points.flatMap(({ days, bounds }) => bounds === null ? [] : [`M${x(days)} ${y(bounds.low)}V${y(bounds.high)}`])
      return lines.length === 0 ? '' : `<path data-series="${escapeHtml(name)}" stroke="${color}" stroke-opacity=".4" d="${lines.join('')}"/>`
    }),
    // The leading candidates are drawn last, on top.
    ...[...series].reverse().map(({ name, color, points, result }) => [
      `<g data-series="${escapeHtml(name)}" data-dots="" fill="${color}" data-result="${result === undefined ? '–' : formatPercentage(result)}">`,
      ...points.map(({ pollIndex, days, percentage, bounds }) => {
        const boundsText = bounds === null ? '–' : `${formatBound(bounds.low)} à ${formatBound(bounds.high)} %`
        return `<circle cx="${x(days)}" cy="${y(percentage)}" r="2" data-poll="${pollIndex}" data-percentage="${formatPercentage(percentage)}" data-bounds="${boundsText}"/>`
      }),
      '</g>'
    ].join('\n')),
    '</svg>'
  ].join('\n')
}

function drawChart (roundNumber: 1 | 2, rowsByYear: Map<string, Row[]>, roundsByYear: Map<string, Round[]>): string {
  const width = 1200
  const height = 520
  const margin = { top: 60, right: 20, bottom: 50, left: 50 }
  const series = [...rowsByYear].map(([year, rows]) => ({
    year,
    polls: rows.map(({ poll }) => poll).filter(poll => poll.round === roundNumber && typeof poll.reliabilityScore === 'number')
  })).filter(({ polls }) => polls.length > 0)
  const polls = series.flatMap(({ polls }) => polls)
  const maxDays = Math.max(...polls.map(({ daysBeforeVote }) => daysBeforeVote ?? 0))
  const maxScore = Math.ceil(Math.max(...polls.map(({ reliabilityScore }) => reliabilityScore ?? 0)))
  const x = (days: number): number => Math.round((width - margin.right - days / maxDays * (width - margin.left - margin.right)) * 10) / 10
  const y = (value: number): number => Math.round((height - margin.bottom - value / maxScore * (height - margin.top - margin.bottom)) * 10) / 10
  const title = roundNumber === 1 ? '1er tour' : '2nd tour'
  const xTicks = range(maxDays, 365 / 4).map(Math.round)
  // The elections with the most polls are drawn first, so that they don't hide the others.
  const drawingOrder = [...series].sort((a, b) => b.polls.length - a.polls.length)
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" data-chart="scores" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="monospace" font-size="12" role="group" aria-label="${title} : score de fiabilité des sondages selon le nombre de jours avant le vote">`,
    `<text x="${margin.left}" y="18" font-size="16" font-weight="bold">${title}</text>`,
    drawLegend([...series].map(({ year }) => ({ name: year, color: electionColors[year] ?? 'black' })).sort((a, b) => a.name.localeCompare(b.name)), margin.left, width - margin.right, 38).svg,
    ...range(maxScore, 2).map(value => `<line x1="${margin.left}" x2="${width - margin.right}" y1="${y(value)}" y2="${y(value)}" stroke="#ddd"/><text x="${margin.left - 8}" y="${y(value) + 4}" text-anchor="end">${value}</text>`),
    ...xTicks.map(days => `<line x1="${x(days)}" x2="${x(days)}" y1="${height - margin.bottom}" y2="${height - margin.bottom + 5}" stroke="#666"/><text x="${x(days)}" y="${height - margin.bottom + 18}" text-anchor="middle">${days === 0 ? 0 : -days}</text>`),
    `<text x="${(margin.left + width - margin.right) / 2}" y="${height - 10}" text-anchor="middle">Jours avant le vote</text>`,
    `<text transform="translate(14 ${(margin.top + height - margin.bottom) / 2}) rotate(-90)" text-anchor="middle">Score (0 = parfait)</text>`,
    ...drawingOrder.map(({ year, polls }) => {
      const round = roundsByYear.get(year)?.[roundNumber - 1]
      if (round === undefined) throw new Error(`No result for ${year}`)
      const candidates = mainCandidates(round)
      const results = candidates.map(({ name, percentageOfValid }) => [name, formatPercentage(percentageOfValid)])
      return [
        `<g fill="${electionColors[year]}" data-series="${year}" data-dots="" data-results="${escapeHtml(JSON.stringify(results))}">`,
        ...polls.map(poll => {
          const estimates = candidates.map(({ name }) => describeEstimate(poll, name))
          return `<circle cx="${x(poll.daysBeforeVote ?? 0)}" cy="${y(poll.reliabilityScore ?? 0)}" r="2" data-dates="${formatDates(poll.dates)}" data-pollster="${escapeHtml(poll.pollster)}" data-score="${poll.reliabilityScore?.toFixed(2).replace('.', ',')}" data-estimates="${escapeHtml(JSON.stringify(estimates))}"/>`
        }),
        '</g>'
      ].join('\n')
    }),
    '</svg>'
  ].join('\n')
}

// Runs in the page: shows the polls whose dot is the closest to the pointer.
const tooltipScript = `
const tooltip = document.querySelector('#tooltip')
const maxDistance = 12
let activeDot = null

function addElement (parent, tagName, text) {
  const element = document.createElement(tagName)
  element.textContent = text
  parent.append(element)
  return element
}

function hideTooltip () {
  activeDot?.setAttribute('r', 2)
  activeDot = null
  tooltip.hidden = true
}

function addTable (parent, rows) {
  const table = addElement(parent, 'table', '')
  rows.forEach((cells, index) => {
    const row = addElement(table, 'tr', '')
    for (const text of cells) addElement(row, index === 0 ? 'th' : 'td', text)
  })
}

function describeStackedDots (dots) {
  const rows = dots.map(dot => {
    const { poll, percentage, bounds } = dot.dataset
    const [dates, pollster] = JSON.parse(dot.ownerSVGElement.dataset.polls)[poll]
    const { series, result } = dot.parentNode.dataset
    return [dates, pollster, series, percentage, bounds, result]
  })
  // The line-ups of one poll often give a candidate the same percentage.
  const distinctRows = [...new Map(rows.map(row => [row.join('|'), row])).values()]
  const block = document.createElement('div')
  addTable(block, [['Dates', 'Sondeur', 'Candidat', 'Sondage', 'Marge', 'Résultat'], ...distinctRows])
  return block
}

function describeDot (dot) {
  const { series, results, result } = dot.parentNode.dataset
  const block = document.createElement('div')
  if (dot.dataset.poll === undefined) {
    const { dates, pollster, score, estimates } = dot.dataset
    const pollEstimates = JSON.parse(estimates)
    addElement(addElement(block, 'div', ''), 'strong', dates)
    addElement(block, 'div', series + ', ' + pollster + ', score ' + score)
    addTable(block, [['Candidat', 'Sondage', 'Résultat'], ...JSON.parse(results).map(([name, result], index) => [name, pollEstimates[index], result])])
    return block
  }
  const { poll, percentage, bounds } = dot.dataset
  const [dates, pollster, score] = JSON.parse(dot.ownerSVGElement.dataset.polls)[poll]
  addElement(addElement(block, 'div', ''), 'strong', dates)
  addElement(block, 'div', pollster + (score === null ? '' : ', score ' + score))
  addTable(block, [['Candidat', 'Sondage', 'Marge', 'Résultat'], [series, percentage, bounds, result]])
  return block
}

function showTooltip (event, dots) {
  const box = event.currentTarget.getBoundingClientRect()
  const pointerX = event.clientX - box.left
  const pointerY = event.clientY - box.top
  let closest = null
  let closestDistance = maxDistance
  for (const { dot, x, y } of dots) {
    if (dot.parentNode.style.display === 'none') continue
    const distance = Math.hypot(x - pointerX, y - pointerY)
    if (distance > closestDistance) continue
    closest = dot
    closestDistance = distance
  }
  if (closest === null) return hideTooltip()
  if (closest !== activeDot) {
    hideTooltip()
    activeDot = closest
    activeDot.setAttribute('r', 5)
    tooltip.replaceChildren()
    // Several polls can share one position: they are all listed.
    const activePosition = dots.find(({ dot }) => dot === activeDot)
    const samePosition = dots.filter(({ dot, x, y }) => dot.parentNode.style.display !== 'none' && x === activePosition.x && y === activePosition.y)
    const isCandidatesStack = samePosition.length > 1 && activeDot.dataset.poll !== undefined
    if (isCandidatesStack) tooltip.append(describeStackedDots(samePosition.map(({ dot }) => dot)))
    else samePosition.forEach(({ dot }) => tooltip.append(describeDot(dot)))
    tooltip.hidden = false
  }
  const offset = 15
  const isTooWide = event.clientX + offset + tooltip.offsetWidth > document.documentElement.clientWidth
  const isTooHigh = event.clientY + offset + tooltip.offsetHeight > document.documentElement.clientHeight
  tooltip.style.left = Math.max(0, isTooWide ? event.clientX - offset - tooltip.offsetWidth : event.clientX + offset) + 'px'
  tooltip.style.top = Math.max(0, isTooHigh ? event.clientY - offset - tooltip.offsetHeight : event.clientY + offset) + 'px'
}

function onPress (element, action) {
  element.addEventListener('click', action)
  element.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    action()
  })
}

function addToggles (chart) {
  const legendItems = [...chart.querySelectorAll('[data-legend]')]
  const toggleAll = chart.querySelector('[data-toggle-all]')
  const isVisible = item => item.getAttribute('aria-pressed') === 'true'
  const setVisible = (item, visible) => {
    item.setAttribute('aria-pressed', visible)
    item.setAttribute('opacity', visible ? 1 : 0.3)
    for (const element of chart.querySelectorAll('[data-series]')) {
      if (element.dataset.series === item.dataset.legend) element.style.display = visible ? '' : 'none'
    }
    toggleAll.textContent = legendItems.every(isVisible) ? 'Tout masquer' : 'Tout afficher'
  }
  for (const item of legendItems) onPress(item, () => setVisible(item, !isVisible(item)))
  onPress(toggleAll, () => {
    const visible = !legendItems.every(isVisible)
    legendItems.forEach(item => setVisible(item, visible))
  })
}

for (const chart of document.querySelectorAll('svg[data-chart]')) {
  addToggles(chart)
  const dots = [...chart.querySelectorAll('[data-dots] circle')].map(dot => ({ dot, x: dot.cx.baseVal.value, y: dot.cy.baseVal.value }))
  chart.addEventListener('pointermove', event => showTooltip(event, dots))
  chart.addEventListener('pointerdown', event => showTooltip(event, dots))
  chart.addEventListener('pointerleave', hideTooltip)
}
`

const rowsByYear = new Map<string, Row[]>()
const roundsByYear = new Map<string, Round[]>()
const sections: Array<(worstScore: number) => string> = []
for (const year of readdirSync(join(root, 'data')).filter(name => /^\d{4}$/.test(name)).sort().reverse()) {
  const resultsPath = join(root, 'data', year, 'results/national.json')
  const rounds: Round[] | null = existsSync(resultsPath) ? JSON.parse(readFileSync(resultsPath, 'utf8')).rounds : null
  if (rounds !== null) roundsByYear.set(year, rounds)
  const voteDates = rounds?.map(({ date }) => date) ?? upcomingVoteDates[year]
  if (voteDates === undefined) throw new Error(`No vote date for ${year}`)
  const rows: Row[] = []
  const seen = new Set<string>()
  let entryCount = 0
  let scoredCount = 0
  for (const file of readdirSync(join(root, 'data', year, 'polls')).sort()) {
    const path = `data/${year}/polls/${file}`
    const content = JSON.parse(readFileSync(join(root, path), 'utf8')) as { polls: Poll[] }
    const isPrimary = file.includes('primary')
    const fileIdentities: string[] = []
    for (const poll of content.polls) {
      delete poll.daysBeforeVote
      delete poll.reliabilityScore
      delete poll.reliabilityScoreMissingReason
      if (poll.isResult) continue
      const round = rounds?.[poll.round - 1]
      const outcome = isPrimary
        ? { reason: 'primary election' }
        : poll.population !== 'national'
          ? { reason: 'not a national poll' }
          : round === undefined ? { reason: 'election not held yet' } : score(poll, round)
      if (!isPrimary) poll.daysBeforeVote = daysBetween(lastDay(poll.dates.end), voteDates[poll.round - 1] ?? '')
      poll.reliabilityScore = 'score' in outcome ? outcome.score : null
      if ('reason' in outcome) poll.reliabilityScoreMissingReason = outcome.reason
      const isAboutTheVote = 'score' in outcome || outcome.reason === 'election not held yet'
      if (!isAboutTheVote) continue
      entryCount += 1
      if ('score' in outcome) scoredCount += 1
      const pollIdentity = identity(poll)
      // Two line-ups of one source can share their major scores: only another source makes a duplicate.
      if (seen.has(pollIdentity)) continue
      fileIdentities.push(pollIdentity)
      rows.push({ poll, path })
    }
    fileIdentities.forEach(pollIdentity => seen.add(pollIdentity))
    writeFileSync(join(root, path), JSON.stringify(content, null, 1) + '\n')
  }
  rows.sort((a, b) => lastDay(b.poll.dates.end).localeCompare(lastDay(a.poll.dates.end)) || b.poll.round - a.poll.round)
  rowsByYear.set(year, rows)
  console.log(`${year}: ${entryCount} entries about the vote, ${scoredCount} scored, ${rows.length} rows, ${rows.filter(({ poll }) => poll.reliabilityScore !== null).length} scored rows`)
  sections.push(worstScore => [
    `<h2 id="${year}">${year}</h2>`,
    drawCandidatesChart(year, rows, rounds?.[0]),
    drawResults('1er tour', rounds?.[0]),
    drawResults('2nd tour', rounds?.[1]),
    '<table>',
    '<thead><tr><th>Jours avant le vote</th><th>Type</th><th>Score de fiabilité</th><th>JSON</th></tr></thead>',
    '<tbody>',
    ...rows.map(({ poll, path }) => `<tr><td>${poll.daysBeforeVote}</td><td>${poll.round === 1 ? '1er tour' : '2nd tour'}</td>${drawScoreCell(poll, worstScore)}<td><a href="${path}#${poll.id}">${poll.id}</a></td></tr>`),
    '</tbody>',
    '</table>'
  ].join('\n'))
}

const worstScore = Math.max(...[...rowsByYear.values()].flat().map(({ poll }) => poll.reliabilityScore ?? 0))

writeFileSync(join(root, 'index.html'), `<!DOCTYPE html>
<html lang="fr" style="scroll-padding-top: 60px; font-family: monospace, monospace">
<head>
<meta charset="utf-8">
<title>Les sondages face aux urnes</title>
</head>
<body>
<h1>Les sondages face aux urnes</h1>
<nav style="position: sticky; top: 0; background: white">
<ol style="display: flex; flex-wrap: wrap; gap: 0 56px; margin: 0; padding: 12px 0 12px 40px">
<li><a href="#overall">Tous les sondages</a></li>
${[...rowsByYear.keys()].map(year => `<li><a href="#${year}">${year}</a></li>`).join('\n')}
</ol>
</nav>
<section id="overall">
${drawChart(1, rowsByYear, roundsByYear)}
${drawChart(2, rowsByYear, roundsByYear)}
<p>Score de fiabilité : écart moyen en points entre le sondage et le résultat, pondéré par le poids de chaque candidat. 0 = parfait. « – » = élection à venir.</p>
</section>
${sections.map(drawSection => drawSection(worstScore)).join('\n')}
<div id="tooltip" hidden style="position: fixed; padding: 8px; border: 1px solid; background: white; pointer-events: none"></div>
<script>${tooltipScript}</script>
</body>
</html>
`)
