import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import './Customers.css'

const PAGE_SIZE = 25
const formatDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'Asia/Kolkata',
})

export default function Customers({ restaurant }) {
  const [contacts, setContacts] = useState([])
  const [hasNext, setHasNext] = useState(false)
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const restaurantId = restaurant.id

  useEffect(() => {
    const controller = new AbortController()

    async function loadContacts() {
      setLoading(true)
      setFailed(false)
      const offset = page * PAGE_SIZE
      try {
        const { data, error } = await supabase
          .from('customer_contacts')
          .select('name, phone, created_at')
          .eq('restaurant_id', restaurantId)
          .order('created_at', { ascending: false })
          .order('phone')
          .range(offset, offset + PAGE_SIZE)
          .abortSignal(controller.signal)

        if (error) throw error
        if (controller.signal.aborted) return
        setContacts(data.slice(0, PAGE_SIZE))
        setHasNext(data.length > PAGE_SIZE)
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    void loadContacts()
    return () => controller.abort()
  }, [restaurantId, page, revision])

  return (
    <>
      <section className="welcome">
        <div>
          <p className="eyebrow">RESTAURANT MANAGEMENT</p>
          <h1>Customers</h1>
          <p>Contact details shared through the QR menu.</p>
        </div>
        <button type="button" className="secondary-button" disabled={loading}
          onClick={() => { setPage(0); setRevision(value => value + 1) }}>
          Refresh
        </button>
      </section>

      <section className="panel customers-panel" aria-label="Customer contacts">
        {loading && <p role="status">Loading customers…</p>}
        {!loading && failed && <p className="auth-error" role="alert">Could not load customers. Try refreshing.</p>}
        {!loading && !failed && (contacts.length > 0 ? (
          <table className="customers-table">
            <thead><tr><th scope="col">Name</th><th scope="col">Phone number</th><th scope="col">Added</th></tr></thead>
            <tbody>
              {contacts.map(contact => (
                <tr key={contact.phone}>
                  <td><strong>{contact.name}</strong></td>
                  <td><a href={`tel:${contact.phone}`}>{contact.phone}</a></td>
                  <td>{formatDate.format(new Date(contact.created_at))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p>No customer contacts to show.</p>)}
        {!loading && !failed && (page > 0 || hasNext) && (
          <div className="customers-pagination">
            <button type="button" className="secondary-button" disabled={page === 0}
              onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page + 1}</span>
            <button type="button" className="secondary-button" disabled={!hasNext}
              onClick={() => setPage(page + 1)}>Next</button>
          </div>
        )}
      </section>
    </>
  )
}
