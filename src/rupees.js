const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })

export function formatPaise(paise) {
  const amount = BigInt(paise ?? 0)
  const magnitude = amount < 0n ? -amount : amount
  const whole = magnitude / 100n
  const parts = currency.formatToParts(amount < 0n ? (whole === 0n ? -0 : -whole) : whole)
  const fraction = String(magnitude % 100n).padStart(2, '0')
  return parts.map(part => part.type === 'fraction' ? fraction : part.value).join('')
}
