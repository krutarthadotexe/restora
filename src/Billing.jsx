import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import { formatPaise as rupees } from './rupees'
import './Billing.css'

const PAGE_SIZE = 25
const DAY_MS = 86_400_000
const INDIA_OFFSET_MS = 19_800_000
const TABLES = ['orders', 'order_items', 'restaurant_tables', 'restaurant_bills']
const METHODS = { cash: 'Cash', upi: 'UPI', card: 'Card' }
const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const dateOnly = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'Asia/Kolkata' })
const formatTime = timestamp => dateTime.format(new Date(timestamp))
const tableLabel = number => number === 'Unassigned' || number == null ? 'Unassigned table' : `Table ${number}`
const historyFields = 'id,bill_number,table_number,customers,created_at,total_paise,paid_at,payment_method'

function Status({ paid }) {
  return <span className={`billing-status${paid ? ' is-paid' : ''}`}>{paid ? 'Paid' : 'Unpaid'}</span>
}

function Receipt({ bill }) {
  return (
    <article className="billing-receipt">
      <header>
        <p>RESTORA · RESTAURANT BILL</p>
        <h2>{bill.restaurant_name}</h2>
        <strong>Bill #{bill.bill_number}</strong>
        <p>{formatTime(bill.created_at)} · {tableLabel(bill.table_number)}</p>
      </header>
      <dl>
        <div><dt>Customers</dt><dd>{bill.customers.join(', ')}</dd></div>
        <div><dt>Orders</dt><dd>{bill.orders.map(order => `#${order.order_number} ${order.customer_name}`).join(' · ')}</dd></div>
      </dl>
      <table>
        <thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead>
        <tbody>
          {bill.items.map((item, index) => (
            <tr key={index}>
              <td>{item.item_name}<small>#{item.order_number} · {item.portion === 'half' ? 'Half' : 'Full'}</small></td>
              <td>{item.quantity}</td><td>{rupees(item.unit_price_paise)}</td><td>{rupees(item.line_total_paise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl>
        <div><dt>Subtotal</dt><dd>{rupees(bill.subtotal_paise)}</dd></div>
        <div className="billing-receipt-total"><dt>Total</dt><dd>{rupees(bill.total_paise)}</dd></div>
        <div><dt>Status</dt><dd>{bill.paid_at ? `Paid · ${METHODS[bill.payment_method]}` : 'Unpaid'}</dd></div>
        {bill.paid_at && <div><dt>Paid at</dt><dd>{formatTime(bill.paid_at)}</dd></div>}
      </dl>
      <p className="billing-receipt-thanks">Thank you for dining with us!</p>
    </article>
  )
}

export default function Billing({ restaurant, onLogout }) {
  const restaurantId = restaurant.id
  const [revision, setRevision] = useState(0)
  const [workspace, setWorkspace] = useState(null)
  const [selectedTable, setSelectedTable] = useState(undefined)
  const [selected, setSelected] = useState([])
  const [view, setView] = useState('tables')
  const [status, setStatus] = useState('all')
  const [date, setDate] = useState('')
  const [page, setPage] = useState(0)
  const [history, setHistory] = useState([])
  const [more, setMore] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [billId, setBillId] = useState(null)
  const [bill, setBill] = useState(null)
  const [method, setMethod] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [billError, setBillError] = useState('')
  const [actionError, setActionError] = useState('')
  const request = useRef(null)
  const billSection = useRef(null)

  useEffect(() => {
    let pending
    let midnight
    function schedule() {
      if (pending) return
      pending = setTimeout(() => {
        pending = undefined
        setRevision(value => value + 1)
      }, 180)
    }
    function scheduleDayChange() {
      const localTime = Date.now() + INDIA_OFFSET_MS
      midnight = setTimeout(() => {
        schedule()
        scheduleDayChange()
      }, DAY_MS - localTime % DAY_MS + 250)
    }
    scheduleDayChange()
    const channel = supabase.channel(`billing:${restaurantId}`)
    const filter = `restaurant_id=eq.${restaurantId}`
    for (const table of TABLES) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, schedule)
    }
    channel.subscribe(status => { if (status === 'SUBSCRIBED') schedule() })
    window.addEventListener('focus', schedule)
    return () => {
      clearTimeout(pending)
      clearTimeout(midnight)
      window.removeEventListener('focus', schedule)
      void supabase.removeChannel(channel)
    }
  }, [restaurantId])

  useEffect(() => {
    const controller = new AbortController()
    void supabase.rpc('restora_billing_workspace', { p_restaurant: restaurantId })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return
        setLoadError(error?.code === 'PGRST202'
          ? 'Billing setup is pending. Apply the table billing migration in Supabase.'
          : error?.message || '')
        if (data) setWorkspace(data)
      })
    return () => controller.abort()
  }, [restaurantId, revision])

  useEffect(() => {
    if (view !== 'history') return
    const controller = new AbortController()
    setHistoryLoading(true)
    setHistoryError('')
    const offset = page * PAGE_SIZE
    const query = supabase.from('restaurant_bills').select(historyFields)
      .eq('restaurant_id', restaurantId).order('created_at', { ascending: false })
      .order('id', { ascending: false }).range(offset, offset + PAGE_SIZE)
    if (status === 'paid') query.not('paid_at', 'is', null)
    if (status === 'unpaid') query.is('paid_at', null)
    if (date) {
      const start = new Date(`${date}T00:00:00+05:30`)
      query.gte('created_at', start.toISOString())
        .lt('created_at', new Date(start.getTime() + DAY_MS).toISOString())
    }
    void query.abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return
      setHistoryLoading(false)
      if (error) { setHistoryError(error.message); return }
      setHistory(data.slice(0, PAGE_SIZE))
      setMore(data.length > PAGE_SIZE)
    })
    return () => controller.abort()
  }, [restaurantId, revision, page, status, date, view])

  useEffect(() => {
    if (!billId) return
    const controller = new AbortController()
    setBillError('')
    void supabase.from('restaurant_bills').select('*')
      .eq('restaurant_id', restaurantId).eq('id', billId).single()
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return
        if (error) { setBillError(error.message); return }
        setBill(data)
      })
    return () => controller.abort()
  }, [restaurantId, billId, revision])

  useEffect(() => {
    if (billId) billSection.current?.focus()
  }, [billId])

  const tableOrders = workspace?.eligible.filter(order => order.table_id === selectedTable) ?? []
  const tableBills = workspace?.unpaid.filter(order => order.table_id === selectedTable) ?? []
  const activeSelection = tableOrders.filter(order => selected.includes(order.id))
  const openedBill = bill?.id === billId ? bill : null
  const selectedValue = activeSelection.reduce((total, order) => total + BigInt(order.total_paise), 0n)
  const currentTable = workspace?.tables.find(table => table.id === selectedTable)

  function refresh() {
    setRevision(value => value + 1)
  }

  function openBill(id, snapshot = null) {
    setActionError('')
    setMethod('')
    setBill(snapshot)
    setBillId(id)
  }

  async function generateBill() {
    if (busy || !activeSelection.length) return
    const ids = activeSelection.map(order => order.id).sort()
    const key = ids.join(',')
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
    setBusy(true)
    setActionError('')
    try {
      const { data, error } = await supabase.rpc('restora_generate_bill', {
        p_restaurant: restaurantId, p_order_ids: ids, p_request: request.current.id,
      })
      if (error) throw error
      openBill(data.id, data)
      setSelected([])
      request.current = null
      refresh()
    } catch (error) {
      setActionError(error.message || 'Could not generate the bill.')
      refresh()
    } finally {
      setBusy(false)
    }
  }

  async function recordPayment(event) {
    event.preventDefault()
    if (!openedBill || openedBill.paid_at || !method || busy) return
    if (!window.confirm(`Confirm ${rupees(openedBill.total_paise)} was received by ${METHODS[method]}?`)) return
    setBusy(true)
    setActionError('')
    try {
      const { data, error } = await supabase.rpc('restora_record_bill_payment', {
        p_restaurant: restaurantId, p_bill: openedBill.id, p_method: method,
      })
      if (error) throw error
      setBill(data)
      refresh()
    } catch (error) {
      setActionError(error.message || 'Could not record the payment.')
    } finally {
      setBusy(false)
    }
  }

  const tables = [...(workspace?.tables ?? [])]
  if (workspace && [...workspace.eligible, ...workspace.unpaid].some(entry => entry.table_id == null)) {
    tables.push({ id: null, table_number: 'Unassigned' })
  }
  for (const pending of workspace?.unpaid ?? []) {
    if (pending.table_id != null && !tables.some(table => table.id === pending.table_id)) {
      tables.push({ id: pending.table_id, table_number: pending.table_number })
    }
  }

  return (
    <main className="billing-portal">
      <div className="billing-shell">
        <header className="billing-top">
          <div className="billing-brand">
            <span aria-hidden="true">R</span>
            <div><p>RESTORA BILLING</p><h1>{restaurant.name}</h1></div>
          </div>
          <div className="billing-top-actions">
            <span>{dateOnly.format(new Date())}</span>
            <button type="button" className="billing-button" onClick={refresh}>Refresh</button>
            <button type="button" className="billing-button" onClick={onLogout}>Sign out</button>
          </div>
        </header>
        {loadError && <p className="billing-error" role="alert">{loadError}</p>}
        {!workspace && !loadError && <p role="status">Loading billing…</p>}
        {workspace && (
          <section className="billing-metrics" aria-label="Billing overview">
            <div>Tables with pending bills<strong>{workspace.pending_tables}</strong></div>
            <div>Total outstanding<strong>{rupees(workspace.outstanding)}</strong></div>
            <div>Bills paid today<strong>{workspace.paid_today}</strong></div>
            <div>Total collected today<strong>{rupees(workspace.collected_today)}</strong></div>
          </section>
        )}

        <nav className="billing-nav" aria-label="Billing sections">
          <button type="button" aria-pressed={view === 'tables'} onClick={() => setView('tables')}>Table billing</button>
          <button type="button" aria-pressed={view === 'history'} onClick={() => setView('history')}>Bill history</button>
        </nav>
        {actionError && !billId && <p className="billing-error" role="alert">{actionError}</p>}

        {view === 'tables' ? (
          <div className="billing-workspace">
            <section className="billing-card billing-table-picker">
              <h2>Tables</h2>
              {tables.map(table => {
                const unbilled = workspace.eligible.filter(order => order.table_id === table.id)
                const pending = workspace.unpaid.filter(order => order.table_id === table.id)
                const balance = [...unbilled, ...pending].reduce((total, item) => total + BigInt(item.total_paise), 0n)
                return (
                  <button key={table.id ?? 'none'} type="button" aria-pressed={selectedTable === table.id}
                    onClick={() => { setSelectedTable(table.id); setSelected([]); setActionError('') }}>
                    <strong>{tableLabel(table.table_number)}</strong>
                    <span>{unbilled.length} eligible · {pending.length} unpaid bill{pending.length === 1 ? '' : 's'}</span>
                    <b>{rupees(balance)}</b>
                  </button>
                )
              })}
              {workspace && !tables.length && <p>No restaurant tables found.</p>}
            </section>

            <section className="billing-card">
              {selectedTable === undefined ? <p>Select a table to view its billable orders.</p> : (
                <>
                  <div className="billing-section-heading">
                    <div><h2>{tableLabel(currentTable?.table_number ?? tableBills[0]?.table_number)}</h2>
                      <p>Ready and served orders are eligible for billing.</p></div>
                    <button type="button" className="billing-button billing-primary"
                      disabled={busy || !activeSelection.length} onClick={generateBill}>
                      {busy && !billId ? 'Saving…' : `Generate bill · ${rupees(selectedValue)}`}
                    </button>
                  </div>
                  {!tableOrders.length && <p>No orders awaiting a bill for this table.</p>}
                  {tableOrders.map(order => (
                    <article className="billing-order" key={order.id}>
                      <label>
                        <input type="checkbox" checked={selected.includes(order.id)}
                          disabled={busy || (!selected.includes(order.id) && (selected.length >= 100 || (selectedTable === null && selected.length > 0)))}
                          onChange={event => setSelected(previous => event.target.checked
                            ? [...previous, order.id] : previous.filter(id => id !== order.id))} />
                        <span><strong>#{order.order_number} · {order.customer_name}</strong>
                          <small>{formatTime(order.placed_at)} · {order.status === 'ready' ? 'Ready' : 'Served'}</small></span>
                        <b>{rupees(order.total_paise)}</b>
                      </label>
                      <ul>
                        {order.items.map(item => (
                          <li key={item.id}>
                            <span>{item.item_name} · {item.portion === 'half' ? 'Half' : 'Full'} × {item.quantity}</span>
                            <span>{rupees(item.unit_price_paise)} each · {rupees(item.line_total_paise)}</span>
                          </li>
                        ))}
                      </ul>
                    </article>
                  ))}
                  {tableBills.length > 0 && <h3>Unpaid bills</h3>}
                  {tableBills.map(pending => (
                    <button type="button" className="billing-unpaid-row" key={pending.id} onClick={() => openBill(pending.id)}>
                      <span><strong>Bill #{pending.bill_number}</strong><small>{pending.customers.join(', ')}</small></span>
                      <Status paid={false} /><b>{rupees(pending.total_paise)}</b>
                    </button>
                  ))}
                </>
              )}
            </section>
          </div>
        ) : (
          <section className="billing-card">
            <div className="billing-section-heading">
              <h2>Bill history</h2>
              <div className="billing-filters">
                <label>Status<select value={status} onChange={event => { setStatus(event.target.value); setPage(0) }}>
                  <option value="all">All</option><option value="paid">Paid</option><option value="unpaid">Unpaid</option>
                </select></label>
                <label>Bill date<input type="date" value={date} onChange={event => { setDate(event.target.value); setPage(0) }} /></label>
              </div>
            </div>
            {historyError && <p className="billing-error" role="alert">{historyError}</p>}
            {historyLoading ? <p role="status">Loading bills…</p> : !historyError && (
              history.length ? (
                <div className="billing-history-scroll"><table className="billing-history">
                  <thead><tr><th>Bill</th><th>Customers</th><th>Table</th><th>Date</th><th>Total</th><th>Method</th><th>Status</th></tr></thead>
                  <tbody>{history.map(record => (
                    <tr key={record.id}>
                      <td><button type="button" className="billing-link" onClick={() => openBill(record.id)}>#{record.bill_number}</button></td>
                      <td>{record.customers.join(', ')}</td><td>{tableLabel(record.table_number)}</td>
                      <td>{formatTime(record.created_at)}</td><td>{rupees(record.total_paise)}</td>
                      <td>{METHODS[record.payment_method] ?? '—'}</td><td><Status paid={Boolean(record.paid_at)} /></td>
                    </tr>
                  ))}</tbody>
                </table></div>
              ) : <p>No bills match these filters.</p>
            )}
            {!historyLoading && (more || page > 0) && (
              <div className="billing-pagination">
                <button className="billing-button" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
                <span>Page {page + 1}</span>
                <button className="billing-button" type="button" disabled={!more} onClick={() => setPage(page + 1)}>Next</button>
              </div>
            )}
          </section>
        )}

        {billId && (
          <section ref={billSection} tabIndex={-1} className="billing-card billing-open-bill" aria-label="Bill details">
            <div className="billing-section-heading">
              <h2>Bill details</h2>
              <button type="button" className="billing-button" onClick={() => { setBillId(null); setActionError('') }}>Close bill</button>
            </div>
            {billError && <p className="billing-error" role="alert">{billError}</p>}
            {!openedBill && !billError && <p role="status">Loading receipt…</p>}
            {openedBill && (
              <>
                <Receipt bill={openedBill} />
                <div className="billing-receipt-controls">
                  <button type="button" className="billing-button" onClick={() => window.print()}>Print / Save PDF</button>
                  {!openedBill.paid_at && (
                    <form onSubmit={recordPayment}>
                      <label>Payment method<select required value={method} onChange={event => setMethod(event.target.value)}>
                        <option value="">Choose method</option>
                        {Object.entries(METHODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select></label>
                      <button type="submit" className="billing-button billing-primary" disabled={busy || !method}>
                        {busy ? 'Saving…' : 'Record payment received'}
                      </button>
                    </form>
                  )}
                </div>
                {actionError && <p className="billing-error" role="alert">{actionError}</p>}
              </>
            )}
          </section>
        )}
      </div>
    </main>
  )
}
