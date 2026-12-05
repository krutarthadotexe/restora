
import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import { customerSessionRequest } from './customerSession'
import './CustomerMenu.css'

const ORDER_STATUS_LABELS = {
  placed: 'Order received',
  accepted: 'Preparing',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
  cancelled: 'Cancelled',
}

const DIET_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'veg', label: 'Veg only' },
  { value: 'nonveg', label: 'Non-veg only' },
]

function formatPrice(paise) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(paise / 100)
}

function MostOrderedBadge() {
  return (
    <span className="customer-popular-badge">
      <span aria-hidden="true">★</span> Most ordered
    </span>
  )
}

function DishSuggestions({ dishes, cart, onAdd, onClose }) {
  return (
    <section className="customer-suggestions" aria-label="Frequently ordered together">
      <header>
        <h4>Frequently ordered together</h4>
        <button type="button" className="customer-suggestions-close" aria-label="Close suggestions" onClick={onClose}>
          ×
        </button>
      </header>
      <ul>
        {dishes.map(dish => {
          const inCart = cart.some(entry => entry.item.id === dish.id)
          return (
            <li key={dish.id}>
              <div><strong>{dish.name}</strong><span>{formatPrice(dish.price_paise)}</span></div>
              <button
                type="button"
                className="customer-add"
                aria-label={inCart ? `${dish.name} is in your cart` : `Add ${dish.name}`}
                disabled={inCart}
                onClick={() => onAdd(dish)}
              >
                {inCart ? 'Added' : 'Add'}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function GuestDetails({ restaurantName, tableNumber, saving, error, onSave }) {
  return (
    <form className="customer-guest-form" onSubmit={onSave}>
      <div className="customer-guest-heading">
        <p className="customer-eyebrow">TABLE {tableNumber}</p>
        <h1 id="customer-login-title">{restaurantName}</h1>
        <p>Share your details to check in and open the menu.</p>
      </div>
      <label htmlFor="guest-name">Name</label>
      <input id="guest-name" name="name" autoComplete="name" maxLength={80} required />
      <label htmlFor="guest-phone">Phone number</label>
      <input id="guest-phone" name="phone" type="tel" autoComplete="tel" maxLength={25} required />
      {error && <p className="checkout-error" role="alert">{error}</p>}
      <button type="submit" className="checkout-place-order" disabled={saving}>
        {saving ? 'Checking in…' : 'Check in'}
      </button>
    </form>
  )
}

function CustomerLogin(props) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <main className="customer-state customer-check-in">
      <dialog ref={dialog} className="customer-login-dialog" aria-labelledby="customer-login-title"
        onCancel={event => event.preventDefault()}>
        <GuestDetails {...props} />
      </dialog>
    </main>
  )
}

function CustomerOrderHistory({ session, loggingOut, logoutError, onLogout }) {
  if (session.orders.length === 0 && !session?.paid_at) return null

  return (
    <section className="customer-order-history" aria-label="Your table session">
      <div className="customer-order-history-heading">
        <h2>Your orders</h2>
        {session.paid_at && (
          <button type="button" className="customer-add" disabled={loggingOut} onClick={onLogout}>
            {loggingOut ? 'Logging out…' : 'Logout'}
          </button>
        )}
      </div>
      {session.paid_at && (
        <p className="customer-paid" role="status">Payment confirmed · {formatPrice(session.paid_paise)}</p>
      )}
      {logoutError && <p className="checkout-error" role="alert">{logoutError}</p>}
      <ul>
        {session.orders.map(order => (
          <li key={order.order_number}>
            <strong>Order #{order.order_number}</strong>
            <span className="order-status" data-status={order.status}>
              {ORDER_STATUS_LABELS[order.status] ?? order.status}
            </span>
            <span>{formatPrice(order.total_paise)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function CustomerMenu() {
  const [menu, setMenu] = useState(null)
  const [mostOrderedItemIds, setMostOrderedItemIds] = useState(() => new Set())
  const [dietFilter, setDietFilter] = useState('all')
  const [suggestionDishId, setSuggestionDishId] = useState(null)
  const [suggestionIds, setSuggestionIds] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [cart, setCart] = useState([])
  const [showCheckout, setShowCheckout] = useState(false)
  const checkoutDialog = useRef(null)
  const [session, setSession] = useState(undefined)
  const [sessionError, setSessionError] = useState('')
  const [restoreAttempt, setRestoreAttempt] = useState(0)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const checkoutRequest = useRef(null)
  const hasSession = Boolean(session)
  const [savingGuest, setSavingGuest] = useState(false)
  const [guestError, setGuestError] = useState('')
  const [customerNote, setCustomerNote] = useState('')
  const [placingOrder, setPlacingOrder] = useState(false)
  const [orderError, setOrderError] = useState('')
  const [confirmedOrder, setConfirmedOrder] = useState(null)
  const [qrDetails, setQrDetails] = useState(null)

  useEffect(() => {
    async function loadMenu() {
      const params = new URLSearchParams(window.location.search)
      const restaurantSlug = params.get('restaurant')
      const tableToken = params.get('table')

      if (!restaurantSlug || !tableToken) {
        setError('Invalid QR code. Please scan the restaurant QR code again.')
        setLoading(false)
        return
      }

      setQrDetails({ restaurantSlug, tableToken })

      const { data, error: menuError } = await supabase.rpc(
        'get_customer_menu',
        {
          p_restaurant_slug: restaurantSlug,
          p_table_token: tableToken,
        }
      )

      if (menuError) {
        console.error(menuError)
        setError('Unable to load the menu. Please try scanning the QR code again.')
      } else {
        setMenu(data)
      }

      setLoading(false)
    }

    loadMenu()
  }, [])

  useEffect(() => {
    if (!qrDetails || !menu || !hasSession) return

    const controller = new AbortController()
    supabase.rpc('get_customer_top_dishes_by_category', {
      p_restaurant_slug: qrDetails.restaurantSlug,
      p_table_token: qrDetails.tableToken,
    }).abortSignal(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) {
        setMostOrderedItemIds(new Set(Array.isArray(data) ? data : []))
      }
    })

    return () => controller.abort()
  }, [qrDetails, menu, hasSession])

  useEffect(() => {
    if (!qrDetails || suggestionDishId == null) return

    const controller = new AbortController()
    supabase.rpc('get_customer_dish_suggestions', {
      p_restaurant_slug: qrDetails.restaurantSlug,
      p_table_token: qrDetails.tableToken,
      p_menu_item_id: String(suggestionDishId),
      p_is_vegetarian: dietFilter === 'all' ? null : dietFilter === 'veg',
    }).abortSignal(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted && Array.isArray(data)) setSuggestionIds(data)
    })

    return () => controller.abort()
  }, [qrDetails, suggestionDishId, dietFilter])

  // Return customers to the menu a few seconds after successful checkout.
  useEffect(() => {
    if (!confirmedOrder) return undefined

    const timeout = setTimeout(() => {
      setConfirmedOrder(null)
    }, 5000)

    return () => clearTimeout(timeout)
  }, [confirmedOrder])

  useEffect(() => {
    if (!qrDetails) return
    const controller = new AbortController()
    setSessionError('')
    customerSessionRequest('restore', qrDetails, {}, controller.signal).then(({ session }) => {
      if (!controller.signal.aborted) setSession(session)
    }).catch(() => {
      if (!controller.signal.aborted) setSessionError('Could not check your session. Please try again.')
    })
    return () => controller.abort()
  }, [qrDetails, restoreAttempt])

  useEffect(() => {
    if (!qrDetails || !hasSession || loggingOut) return
    const controller = new AbortController()
    let interval
    async function refresh() {
      try {
        const { session } = await customerSessionRequest('restore', qrDetails, {}, controller.signal)
        if (controller.signal.aborted) return
        setSession(session)
        if (!session || session.paid_at) setShowCheckout(false)
      } catch {
        // A network error leaves the last authenticated session intact.
      } finally {
        if (!controller.signal.aborted) interval = setTimeout(refresh, 5000)
      }
    }
    interval = setTimeout(refresh, 5000)
    return () => {
      controller.abort()
      clearTimeout(interval)
    }
  }, [qrDetails, hasSession, loggingOut])

  const confirmedStatus = session?.orders.find(order =>
    String(order.order_number) === String(confirmedOrder?.order_number))?.status ?? 'placed'

  useEffect(() => {
    if (!showCheckout) return

    checkoutDialog.current?.showModal()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [showCheckout])

  function addToCart(item, portion = 'full') {
    const price =
      portion === 'half' ? item.half_price_paise : item.price_paise

    if (price == null || item.status !== 'active') return

    setCart(current => {
      const existing = current.find(
        entry => entry.item.id === item.id && entry.portion === portion
      )

      if (existing) {
        return current.map(entry =>
          entry.item.id === item.id && entry.portion === portion
            ? { ...entry, quantity: Math.min(entry.quantity + 1, 99) }
            : entry
        )
      }

      return [...current, { item, portion, price, quantity: 1 }]
    })
  }

  function addMenuDish(item, portion = 'full') {
    addToCart(item, portion)
    if (suggestionDishId !== item.id) {
      setSuggestionIds([])
      setSuggestionDishId(item.id)
    }
  }

  function updateQuantity(itemId, portion, change) {
    setCart(current =>
      current
        .map(entry =>
          entry.item.id === itemId && entry.portion === portion
            ? { ...entry, quantity: Math.min(entry.quantity + change, 99) }
            : entry
        )
        .filter(entry => entry.quantity > 0)
    )
  }

  const cartCount = cart.reduce((sum, entry) => sum + entry.quantity, 0)

  const cartTotal = cart.reduce(
    (sum, entry) => sum + entry.price * entry.quantity,
    0
  )

  async function saveGuestDetails(event) {
    event.preventDefault()
    if (!qrDetails || savingGuest) return

    const form = new FormData(event.currentTarget)
    const name = String(form.get('name')).trim()
    const phone = String(form.get('phone')).replace(/[\s().-]/g, '')
    if (!name || !/^\+?[0-9]{7,15}$/.test(phone)) {
      setGuestError('Enter your name and a valid phone number.')
      return
    }

    setSavingGuest(true)
    setGuestError('')
    try {
      const { session } = await customerSessionRequest('login', qrDetails, { name, phone })
      setSession(session)
    } catch (error) {
      setGuestError(error.message || 'Could not check in. Try again or ask restaurant staff.')
    } finally {
      setSavingGuest(false)
    }
  }

  async function logout() {
    if (!qrDetails || !session?.paid_at || loggingOut) return
    setLoggingOut(true)
    setLogoutError('')
    try {
      await customerSessionRequest('logout', qrDetails)
      checkoutRequest.current = null
      setCart([])
      setCustomerNote('')
      setSuggestionDishId(null)
      setConfirmedOrder(null)
      setShowCheckout(false)
      setGuestError('')
      setSession(null)
    } catch (error) {
      setLogoutError(error.message || 'Could not log out. Please try again.')
    } finally {
      setLoggingOut(false)
    }
  }

  async function placeOrder() {
    if (!qrDetails || !session || session.paid_at || cart.length === 0 || placingOrder) return

    setPlacingOrder(true)
    setOrderError('')

    const orderItems = cart.map(entry => ({
      menu_item_id: entry.item.id,
      portion: entry.portion,
      quantity: entry.quantity,
    }))

    const note = customerNote.trim() || null
    const cartKey = JSON.stringify([orderItems, note])
    if (checkoutRequest.current?.cartKey !== cartKey) {
      checkoutRequest.current = { cartKey, id: crypto.randomUUID() }
    }

    try {
      const { order } = await customerSessionRequest('order', qrDetails, {
        items: orderItems, note, requestId: checkoutRequest.current.id,
      })
      checkoutRequest.current = null
      setSession(previous => {
        if (!previous || previous.orders.some(existing => String(existing.order_number) === String(order.order_number))) {
          return previous
        }
        return { ...previous, orders: [{ ...order, status: 'placed' }, ...previous.orders] }
      })
      setConfirmedOrder(order)
      setCart([])
      setSuggestionDishId(null)
      setCustomerNote('')
      setShowCheckout(false)
    } catch (error) {
      if (error.status === 401) {
        checkoutRequest.current = null
        setShowCheckout(false)
        setSession(null)
        setGuestError(error.message)
      } else {
        setOrderError(error.message || 'Unable to place your order. Please try again.')
      }
    } finally {
      setPlacingOrder(false)
    }
  }

  if (loading) {
    return <main className="customer-state">Loading menu...</main>
  }

  if (error || !menu) {
    return (
      <main className="customer-state">
        <h2>Menu unavailable</h2>
        <p>{error || 'Something went wrong.'}</p>
      </main>
    )
  }

  if (session === undefined) {
    return (
      <main className="customer-state">
        <p role="status">{sessionError || 'Checking your table session…'}</p>
        {sessionError && (
          <button type="button" className="customer-add" onClick={() => setRestoreAttempt(value => value + 1)}>
            Retry
          </button>
        )}
      </main>
    )
  }

  if (!session) {
    return (
      <CustomerLogin
        restaurantName={menu.restaurant.name}
        tableNumber={menu.table.table_number}
        saving={savingGuest}
        error={guestError}
        onSave={saveGuestDetails}
      />
    )
  }

  if (confirmedOrder) {
    return (
      <main className="customer-state customer-confirmation">
        <div className="confirmation-icon">✓</div>
        <p className="customer-eyebrow">RESTORA</p>
        <h1>Order placed!</h1>
        <p>Your order has been sent to the restaurant.</p>

        <div className="confirmation-card">
          <span>ORDER NUMBER</span>
          <strong>#{confirmedOrder.order_number}</strong>
          <span>Table {menu.table.table_number}</span>
          <span>{formatPrice(confirmedOrder.total_paise)}</span>
          <span className="order-status" data-status={confirmedStatus} role="status">{ORDER_STATUS_LABELS[confirmedStatus]}</span>
        </div>

        <p className="confirmation-thanks">
          Thank you for ordering with us.
        </p>
      </main>
    )
  }

  const visibleItems = dietFilter === 'all'
    ? menu.items
    : menu.items.filter(item => item.is_vegetarian === (dietFilter === 'veg'))
  const suggestedDishes = suggestionIds
    .map(id => visibleItems.find(item => String(item.id) === id
      && item.status === 'active' && item.price_paise != null))
    .filter(Boolean)
  const uncategorizedItems = visibleItems.filter(item => item.category_id === null)
  const categories = menu.categories.filter(category =>
    visibleItems.some(item => item.category_id === category.id)
  )

  return (
    <main className="customer-menu">
      <header className="customer-header">
        <div>
          <p className="customer-eyebrow">WELCOME TO</p>
          <h1>{menu.restaurant.name}</h1>
          <p className="customer-table">
            Table {menu.table.table_number}
          </p>
        </div>
        <span className="customer-brand">RESTORA</span>
      </header>

      <CustomerOrderHistory session={session} loggingOut={loggingOut}
        logoutError={logoutError} onLogout={logout} />

      <section className="customer-intro">
        <div>
          <h2>Explore our menu</h2>
          <p>Freshly prepared. Made for you.</p>
        </div>
        <select
          className="customer-diet-filter"
          aria-label="Filter menu by dietary preference"
          value={dietFilter}
          onChange={event => {
            setDietFilter(event.target.value)
            setSuggestionDishId(null)
          }}
        >
          {DIET_FILTERS.map(({ value, label }) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </section>

      {categories.length === 0 && uncategorizedItems.length === 0 && (
        <p className="customer-diet-empty" role="status">
          {dietFilter === 'all' ? 'No menu items to show.' : 'No dishes match this filter.'}
        </p>
      )}

      {categories.map(category => {
        const items = visibleItems.filter(
          item => item.category_id === category.id
        )

        return (
          <section className="customer-category" key={category.id}>
            <h2>{category.name}</h2>

            <div className="customer-items">
              {items.map(item => {
                const fullEntry = cart.find(
                  entry => entry.item.id === item.id && entry.portion === 'full'
                )
                const halfEntry = cart.find(
                  entry => entry.item.id === item.id && entry.portion === 'half'
                )

                return (
                  <article className="customer-item" key={item.id}>
                    {item.image_url && (
                      <img
                        className="customer-item-image"
                        src={item.image_url}
                        alt={item.name}
                      />
                    )}

                    <div className="customer-item-info">
                      <div className="customer-item-title">
                        <span className={item.is_vegetarian ? 'veg-dot' : 'nonveg-dot'} />
                        <h3>{item.name}</h3>
                      </div>
                      {mostOrderedItemIds.has(String(item.id)) && <MostOrderedBadge />}

                      {item.description && (
                        <p className="customer-item-description">
                          {item.description}
                        </p>
                      )}

                      {item.status === 'sold_out' ? (
                        <p className="customer-sold-out">Currently unavailable</p>
                      ) : !session?.paid_at && (
                        <div className="customer-portions">
                          <div className="customer-portion">
                            <span>
                              {item.half_price_paise != null ? 'Full' : 'Price'}
                              <strong>{formatPrice(item.price_paise)}</strong>
                            </span>

                            {fullEntry ? (
                              <div className="customer-quantity">
                                <button aria-label={`Remove one full portion of ${item.name}`} onClick={() => updateQuantity(item.id, 'full', -1)}>−</button>
                                {fullEntry.quantity}
                                <button aria-label={`Add one full portion of ${item.name}`} onClick={() => updateQuantity(item.id, 'full', 1)}>+</button>
                              </div>
                            ) : (
                              <button className="customer-add" onClick={() => addMenuDish(item)}>
                                ADD
                              </button>
                            )}
                          </div>

                          {item.half_price_paise != null && (
                            <div className="customer-portion">
                              <span>
                                Half
                                <strong>{formatPrice(item.half_price_paise)}</strong>
                              </span>

                              {halfEntry ? (
                                <div className="customer-quantity">
                                  <button aria-label={`Remove one half portion of ${item.name}`} onClick={() => updateQuantity(item.id, 'half', -1)}>−</button>
                                  {halfEntry.quantity}
                                  <button aria-label={`Add one half portion of ${item.name}`} onClick={() => updateQuantity(item.id, 'half', 1)}>+</button>
                                </div>
                              ) : (
                                <button className="customer-add" onClick={() => addMenuDish(item, 'half')}>
                                  ADD
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      {!session?.paid_at && suggestionDishId === item.id && suggestedDishes.length > 0 && (
                        <DishSuggestions
                          dishes={suggestedDishes}
                          cart={cart}
                          onAdd={addToCart}
                          onClose={() => setSuggestionDishId(null)}
                        />
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        )
      })}

      {uncategorizedItems.length > 0 && (
        <section className="customer-category">
          <h2>More items</h2>
          <div className="customer-items">
            {uncategorizedItems.map(item => (
                <article className="customer-item" key={item.id}>
                  <div className="customer-item-info">
                    <div className="customer-item-title">
                      <span className={item.is_vegetarian ? 'veg-dot' : 'nonveg-dot'} />
                      <h3>{item.name}</h3>
                    </div>
                    {mostOrderedItemIds.has(String(item.id)) && <MostOrderedBadge />}
                    {item.description && (
                      <p className="customer-item-description">{item.description}</p>
                    )}
                    {item.status === 'sold_out' ? (
                      <p className="customer-sold-out">Currently unavailable</p>
                    ) : !session?.paid_at && (
                      <div className="customer-portions">
                        <div className="customer-portion">
                          <span>
                            Price
                            <strong>{formatPrice(item.price_paise)}</strong>
                          </span>
                          <button className="customer-add" onClick={() => addMenuDish(item)}>
                            ADD
                          </button>
                        </div>
                      </div>
                    )}
                    {!session?.paid_at && suggestionDishId === item.id && suggestedDishes.length > 0 && (
                      <DishSuggestions
                        dishes={suggestedDishes}
                        cart={cart}
                        onAdd={addToCart}
                        onClose={() => setSuggestionDishId(null)}
                      />
                    )}
                  </div>
                </article>
              ))}
          </div>
        </section>
      )}

      {!session?.paid_at && cartCount > 0 && (
        <div className="customer-cart-bar">
          <div>
            <strong>{cartCount} item{cartCount !== 1 ? 's' : ''}</strong>
            <span>{formatPrice(cartTotal)}</span>
          </div>
          <button onClick={() => {
            setShowCheckout(true)
            setOrderError('')
          }}>
            View cart
          </button>
        </div>
      )}

      {showCheckout && (
        <dialog
          className="checkout-panel"
          ref={checkoutDialog}
          aria-labelledby="customer-checkout-title"
          onCancel={event => {
            event.preventDefault()
            if (!placingOrder) setShowCheckout(false)
          }}
        >
          <div className="checkout-scroll">
            <button
              className="checkout-close"
              onClick={() => setShowCheckout(false)}
              aria-label="Close checkout"
              disabled={placingOrder}
            >
              ×
            </button>

            <p className="customer-eyebrow">RESTORA CHECKOUT</p>
            <h2 id="customer-checkout-title">Your order</h2>
            <p className="checkout-table">
              {menu.restaurant.name} · Table {menu.table.table_number}
            </p>

            <div className="checkout-items">
              {cart.map(entry => (
                <div
                  className="checkout-item"
                  key={`${entry.item.id}-${entry.portion}`}
                >
                  <div>
                    <strong>{entry.item.name}</strong>
                    <span>
                      {entry.portion === 'half' ? 'Half' : 'Full'} · {formatPrice(entry.price)}
                    </span>
                  </div>

                  <div className="customer-quantity">
                    <button aria-label={`Remove one ${entry.portion} portion of ${entry.item.name}`} onClick={() => updateQuantity(entry.item.id, entry.portion, -1)}>−</button>
                    {entry.quantity}
                    <button aria-label={`Add one ${entry.portion} portion of ${entry.item.name}`} onClick={() => updateQuantity(entry.item.id, entry.portion, 1)}>+</button>
                  </div>

                  <strong>{formatPrice(entry.price * entry.quantity)}</strong>
                </div>
              ))}
            </div>

            <label className="checkout-note-label" htmlFor="customer-note">
              Special instructions (optional)
            </label>
            <textarea
              id="customer-note"
              className="checkout-note"
              value={customerNote}
              onChange={event => setCustomerNote(event.target.value.slice(0, 500))}
              placeholder="E.g. Less spicy, no onions..."
              maxLength={500}
            />

            {orderError && (
              <p className="checkout-error" role="alert">{orderError}</p>
            )}

          </div>
          <div className="checkout-footer">
            <button
              className="checkout-place-order"
              onClick={placeOrder}
              disabled={placingOrder || cartCount === 0}
            >
              {placingOrder ? 'Placing order...' : `Place order · ${formatPrice(cartTotal)}`}
            </button>
          </div>
        </dialog>
      )}
    </main>
  )
}
