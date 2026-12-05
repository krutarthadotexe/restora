export async function customerSessionRequest(action, qrDetails, payload = {}, signal) {
  async function request() {
    const response = await fetch('/api/customer-session', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...qrDetails, ...payload }),
      signal,
    })
    const data = await response.json()
    if (!response.ok) {
      throw Object.assign(new Error(data.error || 'Customer service is unavailable.'), { status: response.status })
    }
    return data
  }

  // Serialize the initial cookie and login across tabs sharing a QR.
  if (navigator.locks && ['restore', 'login', 'logout'].includes(action)) {
    return navigator.locks.request(
      `restora-table-session:${qrDetails.restaurantSlug}:${qrDetails.tableToken}`,
      { signal },
      request
    )
  }
  return request()
}
