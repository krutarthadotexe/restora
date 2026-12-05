import { mineOrderPatterns } from './fpGrowth.js'

const PAGE_SIZE = 500
const ORDER_BATCH_SIZE = 100
const indiaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function indiaDateKey(date) {
  const parts = Object.fromEntries(indiaDate.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function monthBounds(month) {
  const [year, number] = month.split('-').map(Number)
  const nextMonth = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10)
  return {
    start: new Date(`${month}-01T00:00:00+05:30`).toISOString(),
    end: new Date(`${nextMonth}T00:00:00+05:30`).toISOString(),
    days: new Date(Date.UTC(year, number, 0)).getUTCDate(),
  }
}

async function readPages(buildQuery) {
  const rows = []
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await buildQuery().order('id').range(offset, offset + PAGE_SIZE - 1)
    if (error) throw error
    rows.push(...data)
    if (data.length < PAGE_SIZE) return rows
  }
}

// Match PostgreSQL's C collation for normalized names when frequency and quantity tie.
function compareDishKeys(first, second) {
  const left = Array.from(first)
  const right = Array.from(second)
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const difference = left[index].codePointAt(0) - right[index].codePointAt(0)
    if (difference) return difference
  }
  return left.length - right.length
}

export function summarizeMonth(month, today, orders, items, menuItems, categories) {
  const days = Array.from({ length: monthBounds(month).days }, (_, index) => {
    const date = `${month}-${String(index + 1).padStart(2, '0')}`
    return { date, revenue: 0, orders: 0 }
  }).filter(day => day.date <= today)
  const daysByDate = new Map(days.map(day => [day.date, day]))
  for (const order of orders) {
    const day = daysByDate.get(indiaDateKey(new Date(order.placed_at)))
    if (!day) continue
    day.orders += 1
    day.revenue += Number(order.total_paise)
  }

  const categoryNames = new Map(categories.map(category => [category.id, category.name]))
  const categoryByDish = new Map()
  const dishKey = name => name.trim().toLowerCase()
  for (const item of menuItems) {
    const key = dishKey(item.name)
    const category = categoryNames.get(item.category_id) ?? null
    if (!categoryByDish.has(key)) categoryByDish.set(key, category)
    else if (categoryByDish.get(key) !== category) categoryByDish.set(key, null)
  }

  const dishes = new Map()
  const transactions = new Map()
  const demand = new Map()
  let portions = 0
  for (const item of items) {
    const key = dishKey(item.item_name)
    const dish = dishes.get(key) ?? { name: item.item_name, quantity: 0 }
    const quantity = Number(item.quantity)
    dish.quantity += quantity
    dishes.set(key, dish)
    if (!transactions.has(item.order_id)) transactions.set(item.order_id, new Set())
    transactions.get(item.order_id).add(key)
    portions += quantity

    const category = categoryByDish.get(key) ?? 'Uncategorized'
    demand.set(category, (demand.get(category) ?? 0) + quantity)
  }

  const { support, combinations } = mineOrderPatterns(transactions.values())

  return {
    days,
    dishes: [...dishes.keys()]
      .sort((a, b) => support.get(b) - support.get(a)
        || dishes.get(b).quantity - dishes.get(a).quantity
        || compareDishKeys(a, b))
      .map(key => ({ ...dishes.get(key), orders: support.get(key) })),
    combinations: combinations.map(pattern => ({
      items: pattern.items,
      label: pattern.items.map(key => dishes.get(key).name).join(' + '),
      orders: pattern.count,
    })).sort((a, b) => b.orders - a.orders || b.items.length - a.items.length || a.label.localeCompare(b.label)),
    demand: [...demand].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, quantity]) => ({ name, quantity, share: quantity / portions })),
  }
}

export async function loadAnalytics(supabase, restaurantId, month, now = new Date()) {
  const { start, end } = monthBounds(month)
  const query = (table, fields) =>
    supabase.from(table).select(fields).eq('restaurant_id', restaurantId)

  const [orders, menuItems, categories] = await Promise.all([
    readPages(() => query('orders', 'id, placed_at, total_paise')
      .gte('placed_at', start).lt('placed_at', end).neq('status', 'cancelled')),
    readPages(() => query('menu_items', 'id, name, category_id')),
    readPages(() => query('menu_categories', 'id, name')),
  ])

  const items = []
  for (let start = 0; start < orders.length; start += ORDER_BATCH_SIZE) {
    const orderIds = orders.slice(start, start + ORDER_BATCH_SIZE).map(order => order.id)
    items.push(...await readPages(() => query('order_items', 'id, order_id, item_name, quantity')
      .in('order_id', orderIds)))
  }

  return summarizeMonth(month, indiaDateKey(now), orders, items, menuItems, categories)
}
