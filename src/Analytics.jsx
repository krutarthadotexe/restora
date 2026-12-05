import { useEffect, useId, useState } from 'react'
import { supabase } from './supabase'
import { indiaDateKey, loadAnalytics, monthBounds } from './analyticsData'
import './Analytics.css'

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 })
const count = new Intl.NumberFormat('en-IN')
const percent = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 })
const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function DailyChart({ title, description, days, monthDays, metric, formatValue, formatAxis }) {
  const inputId = useId()
  const [selectedIndex, setSelectedIndex] = useState(null)
  const index = Math.min(selectedIndex ?? days.length - 1, days.length - 1)
  const selected = days[index]
  const maximum = Math.max(1, ...days.map(day => day[metric]))
  const top = metric === 'orders' ? Math.ceil(maximum / 4) * 4 : maximum
  const x = index => 56 + (index / (monthDays - 1)) * 480
  const y = ratio => 158 - ratio * 130
  const points = days.map((day, index) => `${x(index)},${y(day[metric] / top)}`).join(' ')
  const total = days.reduce((sum, day) => sum + day[metric], 0)

  return (
    <section className="panel analytics-chart">
      <div className="panel-heading">
        <div><h2>{title}</h2><p>{description}</p></div>
        <strong>{formatValue(total)}</strong>
      </div>
      <svg viewBox="0 0 550 185" aria-hidden="true" focusable="false">
        {[0, 0.25, 0.5, 0.75, 1].map(ratio => (
          <g key={ratio}>
            <line x1="56" y1={y(ratio)} x2="536" y2={y(ratio)} className="analytics-gridline" />
            <text x="48" y={y(ratio) + 4} textAnchor="end">{formatAxis(top * ratio)}</text>
          </g>
        ))}
        {[1, 5, 10, 15, 20, 25, monthDays].map(day => (
          <text key={day} x={x(day - 1)} y="179" textAnchor="middle">{day}</text>
        ))}
        <polyline points={points} className="analytics-line" />
        {selected && (
          <>
            <line x1={x(index)} x2={x(index)} y1="24" y2="158" className="analytics-guide" />
            <circle cx={x(index)} cy={y(selected[metric] / top)} r="5" className="analytics-dot" />
          </>
        )}
      </svg>
      {selected && (
        <div className="analytics-day">
          <label htmlFor={inputId}>{dayLabel.format(new Date(selected.date))}</label>
          <input id={inputId} aria-label={`Day for ${title.toLowerCase()}`}
            aria-valuetext={`${dayLabel.format(new Date(selected.date))}, ${formatValue(selected[metric])}`}
            type="range" min="0" max={days.length - 1} value={index}
            onChange={event => setSelectedIndex(Number(event.target.value))} />
          <output htmlFor={inputId}>{formatValue(selected[metric])}</output>
        </div>
      )}
    </section>
  )
}

export default function Analytics({ restaurant }) {
  const [selectedMonth, setSelectedMonth] = useState('')
  const currentMonth = indiaDateKey(new Date()).slice(0, 7)
  const month = selectedMonth || currentMonth
  const [report, setReport] = useState(null)
  const [failedMonth, setFailedMonth] = useState(null)
  const restaurantId = restaurant.id

  useEffect(() => {
    let active = true
    let loading = false
    let queued = false

    async function refresh() {
      if (!active) return
      if (loading) {
        queued = true
        return
      }
      loading = true
      try {
        const data = await loadAnalytics(supabase, restaurantId, month)
        if (active) {
          setReport({ month, data })
          setFailedMonth(null)
        }
      } catch {
        if (active) setFailedMonth(month)
      } finally {
        loading = false
        if (queued) {
          queued = false
          void refresh()
        }
      }
    }

    const channel = supabase.channel(`restaurant-analytics:${restaurantId}:${month}`)
    for (const table of ['orders', 'order_items']) {
      channel.on('postgres_changes', {
        event: '*',
        schema: 'public',
        table,
        filter: `restaurant_id=eq.${restaurantId}`,
      }, refresh)
    }
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') void refresh()
    })
    void refresh()
    const interval = setInterval(refresh, 30000)
    return () => {
      active = false
      clearInterval(interval)
      void supabase.removeChannel(channel)
    }
  }, [restaurantId, month])

  const data = report?.month === month ? report.data : null
  const monthDays = monthBounds(month).days

  function moveMonth(offset) {
    const [year, number] = month.split('-').map(Number)
    const nextMonth = new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7)
    setSelectedMonth(nextMonth === currentMonth ? '' : nextMonth)
  }

  return (
    <>
      <section className="welcome">
        <div>
          <p className="eyebrow">RESTAURANT MANAGEMENT</p>
          <h1>Analytics</h1>
          <p>Monthly sales and menu demand from non-cancelled orders.</p>
        </div>
        <div className="analytics-month" role="group" aria-label="Report month">
          <button type="button" className="secondary-button" aria-label="Previous month"
            onClick={() => moveMonth(-1)}>‹</button>
          <span aria-live="polite">{monthLabel.format(new Date(`${month}-01`))}</span>
          <button type="button" className="secondary-button" aria-label="Next month"
            disabled={month === currentMonth} onClick={() => moveMonth(1)}>›</button>
        </div>
      </section>

      {failedMonth === month && (
        <p className="auth-error" role="status">
          {data ? 'Refresh failed. Showing the last loaded report.' : 'Unable to load this report. Retrying…'}
        </p>
      )}
      {!data && failedMonth !== month && <p role="status">Loading analytics…</p>}
      {data && (
        <div className="analytics-layout">
          <DailyChart key={`revenue-${month}`} title="Monthly revenue"
            description="Daily income based on order totals, India time."
            days={data.days} monthDays={monthDays} metric="revenue"
            formatValue={value => money.format(value / 100)}
            formatAxis={value => `₹${compact.format(value / 100)}`} />
          <DailyChart key={`customers-${month}`} title="Daily customer activity"
            description="Orders per day used as the customer activity measure."
            days={data.days} monthDays={monthDays} metric="orders"
            formatValue={value => `${count.format(value)} ${value === 1 ? 'order' : 'orders'}`}
            formatAxis={value => compact.format(value)} />

          <section className="panel">
            <div className="panel-heading">
              <div><h2>Most ordered dishes</h2><p>Ranked by how many orders contain each dish.</p></div>
            </div>
            {data.dishes.length ? (
              <ol className="analytics-ranking">
                {data.dishes.slice(0, 5).map(dish => (
                  <li key={dish.name}>
                    <span>{dish.name}</span>
                    <strong>{count.format(dish.orders)} {dish.orders === 1 ? 'order' : 'orders'}</strong>
                    <small>{count.format(dish.quantity)} {dish.quantity === 1 ? 'portion' : 'portions'}</small>
                  </li>
                ))}
              </ol>
            ) : <p className="analytics-empty">No dishes ordered this month.</p>}
          </section>

          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Frequently ordered together</h2>
                <p>Two or three dishes appearing together in at least two orders.</p>
              </div>
            </div>
            {data.combinations.length ? (
              <ol className="analytics-ranking">
                {data.combinations.slice(0, 5).map(pattern => (
                  <li key={JSON.stringify(pattern.items)}>
                    <span>{pattern.label}</span>
                    <strong>{count.format(pattern.orders)} orders</strong>
                  </li>
                ))}
              </ol>
            ) : <p className="analytics-empty">No repeated dish combinations this month.</p>}
          </section>

          <section className="panel">
            <div className="panel-heading">
              <div><h2>Market analysis</h2><p>Share of portions ordered by menu category.</p></div>
            </div>
            {data.demand.length ? (
              <ul className="analytics-demand">
                {data.demand.map(category => (
                  <li key={category.name}>
                    <div><span>{category.name}</span><strong>{percent.format(category.share)}</strong></div>
                    <div className="analytics-track" aria-hidden="true">
                      <div style={{ width: percent.format(category.share) }} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="analytics-empty">No category demand this month.</p>}
          </section>
        </div>
      )}
    </>
  )
}
