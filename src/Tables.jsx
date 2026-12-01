
import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { supabase } from './supabase'

function Tables({ restaurant }) {
  const [tables, setTables] = useState([])
  const [tableNumber, setTableNumber] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selectedTable, setSelectedTable] = useState(null)

  async function loadTables() {
    if (!restaurant?.id) return

    setLoading(true)
    setError('')

    const { data, error } = await supabase
      .from('restaurant_tables')
      .select('id, table_number, qr_token, is_active, created_at')
      .eq('restaurant_id', restaurant.id)
      .order('created_at', { ascending: true })

    if (error) {
      setError(error.message)
    } else {
      setTables(data || [])
    }

    setLoading(false)
  }

  useEffect(() => {
    loadTables()
  }, [restaurant?.id])

  async function handleAddTable(e) {
    e.preventDefault()
    setError('')
    setNotice('')

    const cleanNumber = tableNumber.trim()

    if (!cleanNumber) {
      setError('Enter a table number or name.')
      return
    }

    if (cleanNumber.length > 20) {
      setError('Table number must be 20 characters or fewer.')
      return
    }

    if (
      tables.some(
        table =>
          table.table_number.toLowerCase() === cleanNumber.toLowerCase()
      )
    ) {
      setError('This table already exists.')
      return
    }

    setSaving(true)

    const { data, error } = await supabase
      .from('restaurant_tables')
      .insert({
        restaurant_id: restaurant.id,
        table_number: cleanNumber,
      })
      .select('id, table_number, qr_token, is_active, created_at')
      .single()

    if (error) {
      setError(error.message)
    } else {
      setTables(previous => [...previous, data])
      setTableNumber('')
      setNotice(`Table ${cleanNumber} created successfully.`)
    }

    setSaving(false)
  }

  async function handleToggleTable(table) {
    setError('')
    setNotice('')

    const { data, error } = await supabase
      .from('restaurant_tables')
      .update({ is_active: !table.is_active })
      .eq('id', table.id)
      .eq('restaurant_id', restaurant.id)
      .select('id, table_number, qr_token, is_active, created_at')
      .single()

    if (error) {
      setError(error.message)
      return
    }

    setTables(previous =>
      previous.map(item => item.id === table.id ? data : item)
    )

    if (!data.is_active && selectedTable?.id === table.id) {
      setSelectedTable(null)
    }

    setNotice(
      data.is_active
        ? `Table ${table.table_number} activated.`
        : `Table ${table.table_number} deactivated.`
    )
  }

  async function handleDeleteTable(table) {
    const confirmed = window.confirm(
      `Permanently delete Table ${table.table_number}?`
    )

    if (!confirmed) return

    setError('')
    setNotice('')

    const { error } = await supabase
      .from('restaurant_tables')
      .delete()
      .eq('id', table.id)
      .eq('restaurant_id', restaurant.id)

    if (error) {
      setError(error.message)
      return
    }

    setTables(previous =>
      previous.filter(item => item.id !== table.id)
    )

    if (selectedTable?.id === table.id) {
      setSelectedTable(null)
    }

    setNotice(`Table ${table.table_number} deleted.`)
  }

  function getTableUrl(table) {
    const url = new URL('/menu', window.location.origin)

    url.searchParams.set('restaurant', restaurant.slug)
    url.searchParams.set('table', table.qr_token)

    return url.toString()
  }

  function downloadQr(table) {
    const container = document.getElementById(`qr-${table.id}`)
    const svg = container?.querySelector('svg')

    if (!svg) {
      setError('Unable to generate the QR download.')
      return
    }

    const clone = svg.cloneNode(true)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')

    const svgData = new XMLSerializer().serializeToString(clone)
    const blob = new Blob([svgData], {
      type: 'image/svg+xml;charset=utf-8',
    })

    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')

    link.href = objectUrl
    link.download = `restora-table-${table.table_number}.svg`
    document.body.appendChild(link)
    link.click()
    link.remove()

    URL.revokeObjectURL(objectUrl)
  }

  const styles = {
    page: {
      width: '100%',
    },
    heading: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '16px',
      marginBottom: '24px',
    },
    panel: {
      background: '#ffffff',
      border: '1px solid #e8ebe4',
      borderRadius: '16px',
      padding: '22px',
      marginBottom: '20px',
    },
    form: {
      display: 'flex',
      alignItems: 'end',
      flexWrap: 'wrap',
      gap: '12px',
    },
    field: {
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      flex: '1',
      minWidth: '180px',
    },
    input: {
      width: '100%',
      boxSizing: 'border-box',
      padding: '12px 14px',
      border: '1px solid #dfe4da',
      borderRadius: '9px',
      fontSize: '14px',
      background: '#fff',
      color: '#292e29',
    },
    grid: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
      gap: '16px',
    },
    card: {
      background: '#fff',
      border: '1px solid #e8ebe4',
      borderRadius: '15px',
      padding: '20px',
      minWidth: 0,
    },
    qrBox: {
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      background: '#fff',
      padding: '14px',
      border: '1px solid #edf0e9',
      borderRadius: '12px',
      margin: '16px 0',
    },
    actions: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: '8px',
      marginTop: '14px',
    },
    secondary: {
      background: '#f1f3ed',
      color: '#394337',
      border: '1px solid #e2e7dc',
      borderRadius: '8px',
      padding: '9px 12px',
      cursor: 'pointer',
      fontSize: '13px',
    },
    danger: {
      background: '#fff1ee',
      color: '#a33c2e',
      border: '1px solid #f3d8d2',
      borderRadius: '8px',
      padding: '9px 12px',
      cursor: 'pointer',
      fontSize: '13px',
    },
    muted: {
      color: '#7b8477',
      fontSize: '13px',
    },
  }

  return (
    <div style={styles.page}>
      <section className="welcome">
        <div>
          <p className="eyebrow">RESTAURANT MANAGEMENT</p>
          <h1>Tables & QR codes.</h1>
          <p>
            Create tables and generate unique QR codes for your restaurant.
          </p>
        </div>

        <span className="menu-count">
          {tables.length} {tables.length === 1 ? 'table' : 'tables'}
        </span>
      </section>

      {notice && (
        <div className="app-notice notice-success" role="status">
          {notice}
          <button type="button" onClick={() => setNotice('')}>×</button>
        </div>
      )}

      {error && (
        <div className="app-notice notice-error" role="alert">
          {error}
          <button type="button" onClick={() => setError('')}>×</button>
        </div>
      )}

      <section style={styles.panel}>
        <div className="panel-heading">
          <div>
            <h2>Add a table</h2>
            <p>Create a new table for your restaurant.</p>
          </div>
        </div>

        <form onSubmit={handleAddTable} style={styles.form}>
          <div style={styles.field}>
            <label htmlFor="new-table-number">Table number or name</label>
            <input
              id="new-table-number"
              style={styles.input}
              value={tableNumber}
              onChange={e => setTableNumber(e.target.value)}
              placeholder="e.g. 01, 02, Garden 1"
              maxLength={20}
              required
            />
          </div>

          <button
            type="submit"
            className="primary-button"
            disabled={saving}
          >
            {saving ? 'Creating...' : '+ Create table'}
          </button>
        </form>
      </section>

      <section style={styles.panel}>
        <div className="panel-heading">
          <div>
            <h2>Your tables</h2>
            <p>Each table has its own unique QR code.</p>
          </div>

          <button
            type="button"
            className="secondary-button"
            onClick={loadTables}
            disabled={loading}
          >
            ↻ Refresh
          </button>
        </div>

        {loading ? (
          <p style={styles.muted}>Loading your tables...</p>
        ) : tables.length === 0 ? (
          <div className="empty-menu">
            <h3>No tables created yet</h3>
            <p>Create your first table above to generate its QR code.</p>
          </div>
        ) : (
          <div style={styles.grid}>
            {tables.map(table => (
              <article style={styles.card} key={table.id}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <div>
                    <p className="eyebrow">RESTAURANT TABLE</p>
                    <h2 style={{ margin: '5px 0' }}>
                      Table {table.table_number}
                    </h2>
                  </div>

                  <span
                    style={{
                      fontSize: '12px',
                      color: table.is_active ? '#47764d' : '#a33c2e',
                      background: table.is_active ? '#edf5eb' : '#fff1ee',
                      padding: '6px 9px',
                      borderRadius: '20px',
                    }}
                  >
                    {table.is_active ? 'Active' : 'Inactive'}
                  </span>
                </div>

                {table.is_active ? (
                  <>
                    <div
                      id={`qr-${table.id}`}
                      style={styles.qrBox}
                    >
                      <QRCodeSVG
                        value={getTableUrl(table)}
                        size={170}
                        level="H"
                        includeMargin
                      />
                    </div>

                    <p style={styles.muted}>
                      Scan to open the menu for this table.
                    </p>

                    <div style={styles.actions}>
                      <button
                        type="button"
                        style={styles.secondary}
                        onClick={() => setSelectedTable(table)}
                      >
                        Preview QR
                      </button>

                      <button
                        type="button"
                        className="primary-button"
                        onClick={() => downloadQr(table)}
                      >
                        Download QR
                      </button>
                    </div>
                  </>
                ) : (
                  <div style={styles.qrBox}>
                    <p style={styles.muted}>QR code deactivated</p>
                  </div>
                )}

                <div style={styles.actions}>
                  <button
                    type="button"
                    style={styles.secondary}
                    onClick={() => handleToggleTable(table)}
                  >
                    {table.is_active ? 'Deactivate' : 'Activate'}
                  </button>

                  <button
                    type="button"
                    style={styles.danger}
                    onClick={() => handleDeleteTable(table)}
                  >
                    Delete table
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {selectedTable && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`QR code for table ${selectedTable.table_number}`}
          onClick={() => setSelectedTable(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(20, 25, 20, 0.55)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            padding: '20px',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: '#fff',
              borderRadius: '18px',
              padding: '28px',
              width: '100%',
              maxWidth: '360px',
              textAlign: 'center',
            }}
          >
            <p className="eyebrow">RESTORA MENU</p>
            <h2>Table {selectedTable.table_number}</h2>

            <div style={styles.qrBox}>
              <QRCodeSVG
                value={getTableUrl(selectedTable)}
                size={230}
                level="H"
                includeMargin
              />
            </div>

            <p style={styles.muted}>
              Scan this QR code to open the table's menu.
            </p>

            <div style={styles.actions}>
              <button
                type="button"
                className="primary-button"
                onClick={() => downloadQr(selectedTable)}
              >
                Download QR
              </button>

              <button
                type="button"
                className="secondary-button"
                onClick={() => setSelectedTable(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Tables
