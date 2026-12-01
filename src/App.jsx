
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import Tables from './Tables.jsx'
import CustomerMenu from './CustomerMenu.jsx'
import Orders from './Orders.jsx'
import './App.css'

const ITEM_FIELDS =
  'id, name, description, price_paise, half_price_paise, is_vegetarian, status, category_id, sort_order, image_url'

const CATEGORY_FIELDS = 'id, name, sort_order, is_active'

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: '▦' },
  { id: 'orders', label: 'Orders', icon: '≡' },
  { id: 'menu', label: 'Menu management', icon: '▤' },
  { id: 'tables', label: 'Tables & QR codes', icon: '▦' },
  { id: 'customers', label: 'Customers', icon: '♙', comingSoon: true },
  { id: 'analytics', label: 'Analytics', icon: '▥', comingSoon: true },
  { id: 'settings', label: 'Settings', icon: '⚙', comingSoon: true },
]

// EXISTING OWNER DASHBOARD
function DashboardApp() {
  // Authentication
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)

  // Restaurant
  const [restaurant, setRestaurant] = useState(null)
  const [restaurantLoading, setRestaurantLoading] = useState(true)
  const [restaurantName, setRestaurantName] = useState('')
  const [restaurantError, setRestaurantError] = useState('')
  const [creatingRestaurant, setCreatingRestaurant] = useState(false)
  const [restaurantReloadKey, setRestaurantReloadKey] = useState(0)

  // Navigation
  const [activeView, setActiveView] = useState('overview')

  // Menu data
  const [categories, setCategories] = useState([])
  const [menuItems, setMenuItems] = useState([])
  const [menuLoading, setMenuLoading] = useState(false)
  const [menuError, setMenuError] = useState('')
  const [menuReloadKey, setMenuReloadKey] = useState(0)

  // Notifications
  const [notice, setNotice] = useState(null)

  // Category form
  const [categoryName, setCategoryName] = useState('')
  const [categorySaving, setCategorySaving] = useState(false)
  const [categoryFormError, setCategoryFormError] = useState('')
  const [editingCategoryId, setEditingCategoryId] = useState(null)

  // Dish form
  const [itemName, setItemName] = useState('')
  const [itemDescription, setItemDescription] = useState('')
  const [itemPrice, setItemPrice] = useState('')
  const [halfPrice, setHalfPrice] = useState('')
  const [itemCategoryId, setItemCategoryId] = useState('')
  const [isVegetarian, setIsVegetarian] = useState(true)
  const [itemStatus, setItemStatus] = useState('active')
  const [itemSaving, setItemSaving] = useState(false)
  const [itemFormError, setItemFormError] = useState('')
  const [editingItemId, setEditingItemId] = useState(null)

  // Image upload
  const [selectedImage, setSelectedImage] = useState(null)
  const [imageUrl, setImageUrl] = useState('')

  // Action states
  const [deletingId, setDeletingId] = useState(null)
  const [updatingStatusId, setUpdatingStatusId] = useState(null)

  function showNotice(message, type = 'success') {
    setNotice({ message, type })
  }

  function resetDishForm() {
    setEditingItemId(null)
    setItemName('')
    setItemDescription('')
    setItemPrice('')
    setHalfPrice('')
    setItemCategoryId('')
    setIsVegetarian(true)
    setItemStatus('active')
    setItemFormError('')
    setSelectedImage(null)
    setImageUrl('')

    const input = document.getElementById('item-image')
    if (input) input.value = ''
  }

  function resetCategoryForm() {
    setEditingCategoryId(null)
    setCategoryName('')
    setCategoryFormError('')
  }

  function navigateTo(view) {
    setActiveView(view)

    if (['customers', 'analytics', 'settings'].includes(view)) {
      showNotice(
        'This section will be developed in the next stage.',
        'info'
      )
      return
    }

    setNotice(null)
  }

  // Release temporary browser image previews
  useEffect(() => {
    return () => {
      if (imageUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(imageUrl)
      }
    }
  }, [imageUrl])

  // Authentication session
  useEffect(() => {
    let mounted = true

    async function getInitialSession() {
      const { data, error } = await supabase.auth.getSession()

      if (!mounted) return

      if (error) setAuthError(error.message)

      setSession(data?.session ?? null)
      setLoading(false)
    }

    getInitialSession()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (!mounted) return

      setSession(newSession)
      setLoading(false)
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  // Load restaurant
  useEffect(() => {
    let cancelled = false

    async function loadRestaurant() {
      if (!session) {
        setRestaurant(null)
        setRestaurantError('')
        setRestaurantLoading(false)
        return
      }

      setRestaurantLoading(true)
      setRestaurantError('')

      try {
        const { data: memberships, error } = await supabase
          .from('restaurant_memberships')
          .select('restaurant_id')
          .order('created_at', { ascending: true })
          .limit(1)

        if (cancelled) return
        if (error) throw error

        if (!memberships?.length) {
          setRestaurant(null)
          setRestaurantLoading(false)
          return
        }

        const { data, error: lookupError } = await supabase
          .from('restaurants')
          .select('id, name, slug')
          .eq('id', memberships[0].restaurant_id)
          .single()

        if (cancelled) return
        if (lookupError) throw lookupError

        setRestaurant(data)
      } catch (error) {
        if (!cancelled) {
          setRestaurant(null)
          setRestaurantError(
            error.message || 'Unable to load your restaurant.'
          )
        }
      } finally {
        if (!cancelled) setRestaurantLoading(false)
      }
    }

    loadRestaurant()

    return () => {
      cancelled = true
    }
  }, [session, restaurantReloadKey])

  // Load menu
  useEffect(() => {
    let cancelled = false

    async function loadMenu() {
      if (!restaurant?.id) {
        setCategories([])
        setMenuItems([])
        setMenuLoading(false)
        setMenuError('')
        return
      }

      setMenuLoading(true)
      setMenuError('')

      try {
        const [categoryResult, itemResult] = await Promise.all([
          supabase
            .from('menu_categories')
            .select(CATEGORY_FIELDS)
            .eq('restaurant_id', restaurant.id)
            .order('sort_order'),

          supabase
            .from('menu_items')
            .select(ITEM_FIELDS)
            .eq('restaurant_id', restaurant.id)
            .order('sort_order'),
        ])

        if (cancelled) return

        if (categoryResult.error) throw categoryResult.error
        if (itemResult.error) throw itemResult.error

        setCategories(categoryResult.data || [])
        setMenuItems(itemResult.data || [])
      } catch (error) {
        if (!cancelled) {
          setMenuError(error.message || 'Unable to load your menu.')
        }
      } finally {
        if (!cancelled) setMenuLoading(false)
      }
    }

    loadMenu()

    return () => {
      cancelled = true
    }
  }, [restaurant?.id, menuReloadKey])

  // Login
  async function handleLogin(e) {
    e.preventDefault()
    setAuthError('')

    if (!email.trim() || !password) {
      setAuthError('Enter your email address and password.')
      return
    }

    setAuthLoading(true)

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })

    if (error) setAuthError(error.message)

    setAuthLoading(false)
  }

  // Logout
  async function handleLogout() {
    const { error } = await supabase.auth.signOut()

    if (error) {
      showNotice(error.message, 'error')
      return
    }

    setRestaurant(null)
    setCategories([])
    setMenuItems([])
    setActiveView('overview')
    setNotice(null)
    resetDishForm()
    resetCategoryForm()
  }

  // Create restaurant
  async function handleCreateRestaurant(e) {
    e.preventDefault()
    setRestaurantError('')

    const cleanName = restaurantName.trim()

    if (cleanName.length < 2) {
      setRestaurantError(
        'Restaurant name must contain at least 2 characters.'
      )
      return
    }

    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')

    if (!slug) {
      setRestaurantError(
        'Please use a restaurant name containing letters or numbers.'
      )
      return
    }

    setCreatingRestaurant(true)

    try {
      const { data, error } = await supabase.rpc('create_restaurant', {
        p_name: cleanName,
        p_slug: slug,
      })

      if (error) throw error

      const { data: newRestaurant, error: fetchError } = await supabase
        .from('restaurants')
        .select('id, name, slug')
        .eq('id', data)
        .single()

      if (fetchError) throw fetchError

      setRestaurant(newRestaurant)
      setRestaurantName('')
    } catch (error) {
      setRestaurantError(
        error.message || 'Unable to create your restaurant.'
      )
    } finally {
      setCreatingRestaurant(false)
    }
  }

  // Save category
  async function handleSaveCategory(e) {
    e.preventDefault()
    setCategoryFormError('')

    const cleanName = categoryName.trim()

    if (!cleanName) {
      setCategoryFormError('Enter a category name.')
      return
    }

    if (cleanName.length > 60) {
      setCategoryFormError(
        'Category name must be 60 characters or fewer.'
      )
      return
    }

    if (!restaurant?.id) {
      setCategoryFormError('Restaurant not found.')
      return
    }

    setCategorySaving(true)

    try {
      let result

      if (editingCategoryId) {
        result = await supabase
          .from('menu_categories')
          .update({ name: cleanName })
          .eq('id', editingCategoryId)
          .eq('restaurant_id', restaurant.id)
          .select(CATEGORY_FIELDS)
          .single()
      } else {
        result = await supabase
          .from('menu_categories')
          .insert({
            restaurant_id: restaurant.id,
            name: cleanName,
            sort_order: categories.length,
          })
          .select(CATEGORY_FIELDS)
          .single()
      }

      if (result.error) throw result.error

      if (editingCategoryId) {
        setCategories(previous =>
          previous.map(category =>
            category.id === editingCategoryId ? result.data : category
          )
        )

        showNotice('Category updated successfully.')
      } else {
        setCategories(previous =>
          [...previous, result.data].sort(
            (a, b) => a.sort_order - b.sort_order
          )
        )

        showNotice('Category created successfully.')
      }

      resetCategoryForm()
    } catch (error) {
      setCategoryFormError(error.message || 'Unable to save category.')
    } finally {
      setCategorySaving(false)
    }
  }

  function startEditCategory(category) {
    setEditingCategoryId(category.id)
    setCategoryName(category.name)
    setCategoryFormError('')
  }

  function cancelEditCategory() {
    resetCategoryForm()
  }

  // Delete category
  async function handleDeleteCategory(category) {
    const hasDishes = menuItems.some(
      item => item.category_id === category.id
    )

    if (hasDishes) {
      showNotice(
        'Move or uncategorise this category’s dishes before deleting it.',
        'error'
      )
      return
    }

    if (!window.confirm(`Delete the category "${category.name}"?`)) return

    setDeletingId(category.id)

    try {
      const { error } = await supabase
        .from('menu_categories')
        .delete()
        .eq('id', category.id)
        .eq('restaurant_id', restaurant.id)

      if (error) throw error

      setCategories(previous =>
        previous.filter(item => item.id !== category.id)
      )

      showNotice('Category deleted successfully.')

      if (editingCategoryId === category.id) {
        resetCategoryForm()
      }
    } catch (error) {
      showNotice(error.message, 'error')
    } finally {
      setDeletingId(null)
    }
  }

  // Handle dish image selection
  function handleImageChange(e) {
    const file = e.target.files?.[0]

    if (!file) return

    const allowedTypes = [
      'image/jpeg',
      'image/png',
      'image/webp',
    ]

    if (!allowedTypes.includes(file.type)) {
      setItemFormError('Please select a JPG, PNG or WEBP image.')
      e.target.value = ''
      return
    }

    if (file.size > 5 * 1024 * 1024) {
      setItemFormError('Image must be smaller than 5 MB.')
      e.target.value = ''
      return
    }

    setItemFormError('')
    setSelectedImage(file)
    setImageUrl(URL.createObjectURL(file))
  }

  // Save dish with image upload
  async function handleSaveMenuItem(e) {
    e.preventDefault()
    setItemFormError('')

    if (!restaurant?.id) {
      setItemFormError('Restaurant not found.')
      return
    }

    const cleanName = itemName.trim()
    const cleanDescription = itemDescription.trim()
    const price = Number(itemPrice)
    const half = halfPrice === '' ? null : Number(halfPrice)

    if (!cleanName) {
      setItemFormError('Enter a dish name.')
      return
    }

    if (cleanName.length > 120) {
      setItemFormError('Dish name must be 120 characters or fewer.')
      return
    }

    if (
      itemPrice === '' ||
      !Number.isFinite(price) ||
      price < 0 ||
      !Number.isSafeInteger(Math.round(price * 100))
    ) {
      setItemFormError('Enter a valid full price.')
      return
    }

    if (
      half !== null &&
      (!Number.isFinite(half) ||
        half < 0 ||
        !Number.isSafeInteger(Math.round(half * 100)))
    ) {
      setItemFormError('Enter a valid half price.')
      return
    }

    if (half !== null && half > price) {
      setItemFormError('Half price cannot be greater than full price.')
      return
    }

    if (
      itemCategoryId &&
      !categories.some(category => category.id === itemCategoryId)
    ) {
      setItemFormError('Please select a valid category.')
      return
    }

    setItemSaving(true)

    let newlyUploadedPath = null

    try {
      let uploadedImageUrl = imageUrl || null

      // Upload selected image
      if (selectedImage) {
        const extensions = {
          'image/jpeg': 'jpg',
          'image/png': 'png',
          'image/webp': 'webp',
        }

        const extension = extensions[selectedImage.type]
        const filePath = `${restaurant.id}/${crypto.randomUUID()}.${extension}`

        const { error: uploadError } = await supabase.storage
          .from('menu-images')
          .upload(filePath, selectedImage, {
            contentType: selectedImage.type,
            upsert: false,
          })

        if (uploadError) {
          throw new Error(`Image upload failed: ${uploadError.message}`)
        }

        newlyUploadedPath = filePath

        const { data: publicUrlData } = supabase.storage
          .from('menu-images')
          .getPublicUrl(filePath)

        uploadedImageUrl = publicUrlData.publicUrl
      }

      const itemData = {
        category_id: itemCategoryId || null,
        name: cleanName,
        description: cleanDescription,
        price_paise: Math.round(price * 100),
        half_price_paise:
          half === null ? null : Math.round(half * 100),
        is_vegetarian: isVegetarian,
        status: itemStatus,
        image_url: uploadedImageUrl,
      }

      let result

      if (editingItemId) {
        result = await supabase
          .from('menu_items')
          .update(itemData)
          .eq('id', editingItemId)
          .eq('restaurant_id', restaurant.id)
          .select(ITEM_FIELDS)
          .single()
      } else {
        result = await supabase
          .from('menu_items')
          .insert({
            ...itemData,
            restaurant_id: restaurant.id,
            sort_order: menuItems.length,
          })
          .select(ITEM_FIELDS)
          .single()
      }

      if (result.error) throw result.error

      if (editingItemId) {
        setMenuItems(previous =>
          previous.map(item =>
            item.id === editingItemId ? result.data : item
          )
        )

        showNotice('Dish updated successfully.')
      } else {
        setMenuItems(previous => [...previous, result.data])
        showNotice('Dish added successfully.')
      }

      resetDishForm()
    } catch (error) {
      // Remove a newly uploaded image if the database save failed
      if (newlyUploadedPath) {
        const { error: cleanupError } = await supabase.storage
          .from('menu-images')
          .remove([newlyUploadedPath])

        if (cleanupError) {
          console.error('Image cleanup failed:', cleanupError.message)
        }
      }

      setItemFormError(
        error.message || 'Something went wrong while saving.'
      )
    } finally {
      setItemSaving(false)
    }
  }

  // Edit dish
  function startEditDish(item) {
    setEditingItemId(item.id)
    setItemName(item.name)
    setItemDescription(item.description || '')
    setItemPrice((item.price_paise / 100).toString())

    setHalfPrice(
      item.half_price_paise === null
        ? ''
        : (item.half_price_paise / 100).toString()
    )

    setItemCategoryId(item.category_id || '')
    setIsVegetarian(item.is_vegetarian)
    setItemStatus(item.status)
    setItemFormError('')
    setSelectedImage(null)
    setImageUrl(item.image_url || '')
    setActiveView('menu')
    setNotice(null)
  }

  // Delete dish
  async function handleDeleteDish(item) {
    if (!window.confirm(`Delete "${item.name}" permanently?`)) return

    setDeletingId(item.id)

    try {
      const { error } = await supabase
        .from('menu_items')
        .delete()
        .eq('id', item.id)
        .eq('restaurant_id', restaurant.id)

      if (error) throw error

      setMenuItems(previous =>
        previous.filter(dish => dish.id !== item.id)
      )

      showNotice('Dish deleted successfully.')

      if (editingItemId === item.id) {
        resetDishForm()
      }
    } catch (error) {
      showNotice(error.message, 'error')
    } finally {
      setDeletingId(null)
    }
  }

  // Toggle dish availability
  async function handleToggleAvailability(item) {
    if (item.status === 'archived') {
      showNotice(
        'Archived dishes cannot be toggled. Edit the dish to make it available again.',
        'error'
      )
      return
    }

    const newStatus =
      item.status === 'active' ? 'sold_out' : 'active'

    setUpdatingStatusId(item.id)

    try {
      const { data, error } = await supabase
        .from('menu_items')
        .update({ status: newStatus })
        .eq('id', item.id)
        .eq('restaurant_id', restaurant.id)
        .select(ITEM_FIELDS)
        .single()

      if (error) throw error

      setMenuItems(previous =>
        previous.map(dish => dish.id === item.id ? data : dish)
      )

      showNotice(
        newStatus === 'active'
          ? 'Dish marked as available.'
          : 'Dish marked as sold out.'
      )
    } catch (error) {
      showNotice(error.message, 'error')
    } finally {
      setUpdatingStatusId(null)
    }
  }

  // Loading screen
  if (loading) {
    return <div className="auth-loading">Loading Restora...</div>
  }

  // Login screen
  if (!session) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="brand auth-brand">
            <div className="brand-icon">R</div>
            <div>
              <h2>restora</h2>
              <span>RESTAURANT OS</span>
            </div>
          </div>

          <p className="eyebrow">OWNER WORKSPACE</p>
          <h1>Welcome back.</h1>
          <p className="auth-description">
            Sign in to manage your restaurant.
          </p>

          <form onSubmit={handleLogin}>
            <label htmlFor="login-email">Email address</label>
            <input
              id="login-email"
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
              autoComplete="email"
              required
            />

            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />

            {authError && <p className="auth-error">{authError}</p>}

            <button
              className="primary-button auth-submit"
              type="submit"
              disabled={authLoading}
            >
              {authLoading ? 'Signing in...' : 'Sign in →'}
            </button>
          </form>

          <p className="auth-footer">
            Secure restaurant management by Restora.
          </p>
        </div>
      </div>
    )
  }

  // Restaurant loading screen
  if (restaurantLoading) {
    return (
      <div className="auth-loading">
        Loading your restaurant...
      </div>
    )
  }

  // Restaurant loading error
  if (restaurantError) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1>Unable to load your restaurant.</h1>
          <p className="auth-description">{restaurantError}</p>

          <button
            className="primary-button auth-submit"
            onClick={() => {
              setRestaurantLoading(true)
              setRestaurantReloadKey(previous => previous + 1)
            }}
          >
            Try again
          </button>

          <button
            className="auth-logout"
            type="button"
            onClick={handleLogout}
          >
            Sign out
          </button>
        </div>
      </div>
    )
  }

  // Restaurant setup screen
  if (!restaurant) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="brand auth-brand">
            <div className="brand-icon">R</div>
            <div>
              <h2>restora</h2>
              <span>RESTAURANT OS</span>
            </div>
          </div>

          <p className="eyebrow">GETTING STARTED</p>
          <h1>Set up your restaurant.</h1>
          <p className="auth-description">
            Let's create your restaurant workspace.
          </p>

          {restaurantError && (
            <p className="auth-error">{restaurantError}</p>
          )}

          <form onSubmit={handleCreateRestaurant}>
            <label htmlFor="restaurant-name">Restaurant name</label>
            <input
              id="restaurant-name"
              type="text"
              placeholder="e.g. Botanica Kitchen"
              value={restaurantName}
              onChange={e => setRestaurantName(e.target.value)}
              required
              minLength={2}
              maxLength={100}
            />

            <button
              className="primary-button auth-submit"
              type="submit"
              disabled={creatingRestaurant}
            >
              {creatingRestaurant
                ? 'Creating...'
                : 'Create restaurant →'}
            </button>
          </form>

          <button
            className="auth-logout"
            type="button"
            onClick={handleLogout}
          >
            Sign out
          </button>
        </div>
      </div>
    )
  }

  // Main application
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">R</div>
          <div>
            <h2>restora</h2>
            <span>RESTAURANT OS</span>
          </div>
        </div>

        <div className="restaurant-switch">
          <div className="restaurant-avatar">
            {restaurant.name.charAt(0).toUpperCase()}
          </div>

          <div className="restaurant-info">
            <strong>{restaurant.name}</strong>
            <span>Restaurant account</span>
          </div>

          <span className="switch-arrow">⌄</span>
        </div>

        <p className="nav-label">WORKSPACE</p>

        <nav>
          {NAV_ITEMS.slice(0, 5).map(item => (
            <a
              key={item.id}
              className={`nav-item ${activeView === item.id ? 'active' : ''}`}
              href={`#${item.id}`}
              onClick={e => {
                e.preventDefault()
                navigateTo(item.id)
              }}
            >
              <span>{item.icon}</span>
              {item.label}
            </a>
          ))}

          <p className="nav-label second-label">MANAGEMENT</p>

          {NAV_ITEMS.slice(5).map(item => (
            <a
              key={item.id}
              className={`nav-item ${activeView === item.id ? 'active' : ''}`}
              href={`#${item.id}`}
              onClick={e => {
                e.preventDefault()
                navigateTo(item.id)
              }}
            >
              <span>{item.icon}</span>
              {item.label}
            </a>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="help-card">
            <span>Need a hand?</span>
            <p>Visit our help centre for assistance.</p>
            <a
              href="#help"
              onClick={e => {
                e.preventDefault()
                showNotice(
                  'Help centre will be available soon.',
                  'info'
                )
              }}
            >
              Open help centre ↗
            </a>
          </div>

          <div className="profile">
            <div className="profile-avatar">R</div>

            <div>
              <strong>Restaurant Owner</strong>
              <span>Administrator</span>
            </div>

            <button
              type="button"
              className="auth-logout"
              onClick={handleLogout}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <span>/</span>{' '}
            {activeView === 'overview'
              ? 'Overview'
              : activeView === 'menu'
                ? 'Menu management'
                : NAV_ITEMS.find(item => item.id === activeView)?.label}
          </div>

          <div className="top-actions">
            <span className="live"><i /> Store is open</span>
            <div className="top-avatar">R</div>
          </div>
        </header>

        <div className="content">
          {notice && (
            <div
              className={`app-notice ${
                notice.type === 'error'
                  ? 'notice-error'
                  : notice.type === 'info'
                    ? 'notice-info'
                    : 'notice-success'
              }`}
              role="status"
            >
              <span>{notice.message}</span>

              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notification"
              >
                ×
              </button>
            </div>
          )}

          {activeView === 'orders' ? (
            <Orders restaurant={restaurant} />
          ) : activeView === 'overview' ? (
            <>
              <section className="welcome">
                <div>
                  <p className="eyebrow">RESTAURANT WORKSPACE</p>
                  <h1>{restaurant.name} <span>✳</span></h1>
                  <p>
                    Here's an overview of your restaurant workspace.
                  </p>
                </div>

                <button
                  className="primary-button"
                  onClick={() => navigateTo('menu')}
                >
                  ＋ Add menu item
                </button>
              </section>

              <div className="panel menu-panel">
                <p className="auth-error">
                  Dashboard statistics and recent orders below are
                  demonstration data. Live order and revenue reporting
                  has not been connected yet.
                </p>
              </div>

              <section className="stats">
                {[
                  { label: 'Total orders', value: '128', change: '+12.8%' },
                  { label: 'Revenue today', value: '₹24,850', change: '+8.2%' },
                  { label: 'Average order', value: '₹194', change: '+4.6%' },
                  { label: 'Active tables', value: '08', change: 'Live' },
                ].map(stat => (
                  <div className="stat-card" key={stat.label}>
                    <p>{stat.label}</p>
                    <div className="stat-value">{stat.value}</div>
                    <span className="stat-change">{stat.change}</span>
                  </div>
                ))}
              </section>

              <section className="dashboard-grid">
                <div className="panel orders-panel" id="orders">
                  <div className="panel-heading">
                    <div>
                      <h2>Recent orders</h2>
                      <p>
                        Demonstration orders — live orders are not connected.
                      </p>
                    </div>
                  </div>

                  <div className="order-table">
                    <div className="table-head">
                      <span>ORDER</span>
                      <span>TABLE</span>
                      <span>ITEMS</span>
                      <span>AMOUNT</span>
                      <span>STATUS</span>
                    </div>

                    {[
                      { id: '#1048', table: 'Table 04', items: '2 items', amount: '₹450', status: 'Preparing' },
                      { id: '#1047', table: 'Table 02', items: '3 items', amount: '₹680', status: 'Ready' },
                      { id: '#1046', table: 'Table 08', items: '1 item', amount: '₹220', status: 'Preparing' },
                      { id: '#1045', table: 'Table 01', items: '4 items', amount: '₹890', status: 'Served' },
                    ].map(order => (
                      <div className="order-row" key={order.id}>
                        <strong>{order.id}</strong>
                        <span>{order.table}</span>
                        <span>{order.items}</span>
                        <strong>{order.amount}</strong>
                        <span className={`status ${order.status.toLowerCase()}`}>
                          {order.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="panel quick-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Quick actions</h2>
                      <p>Shortcuts for your daily work.</p>
                    </div>
                  </div>

                  <button
                    className="quick-action"
                    onClick={() => navigateTo('menu')}
                  >
                    <span>＋</span>
                    <div>
                      <strong>Add menu item</strong>
                      <small>Update your restaurant menu</small>
                    </div>
                    <b>→</b>
                  </button>

                  <button
                    type="button"
                    className="quick-action"
                    onClick={() => navigateTo('tables')}
                  >
                    <span>▦</span>
                    <div>
                      <strong>Manage QR codes</strong>
                      <small>Coming in the next development stage</small>
                    </div>
                    <b>→</b>
                  </button>

                  <button
                    type="button"
                    className="quick-action"
                    onClick={() => navigateTo('analytics')}
                  >
                    <span>↗</span>
                    <div>
                      <strong>View reports</strong>
                      <small>Live analytics not connected yet</small>
                    </div>
                    <b>→</b>
                  </button>
                </div>
              </section>
            </>
          ) : activeView === 'menu' ? (
            <>
              <section className="welcome menu-welcome">
                <div>
                  <p className="eyebrow">RESTAURANT MANAGEMENT</p>
                  <h1>Menu management.</h1>
                  <p>
                    Manage categories, dishes and menu availability.
                  </p>
                </div>

                <span className="menu-count">
                  {categories.length} categories · {menuItems.length} dishes
                </span>
              </section>

              {menuError && (
                <div className="panel menu-panel">
                  <p className="auth-error">{menuError}</p>

                  <button
                    className="secondary-button"
                    onClick={() => setMenuReloadKey(previous => previous + 1)}
                  >
                    Retry loading
                  </button>
                </div>
              )}

              <section className="menu-workspace">
                {/* COLUMN 1: CATEGORIES */}
                <div className="panel menu-panel menu-column menu-categories-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Categories</h2>
                      <p>Organise your menu</p>
                    </div>
                    <span>{categories.length}</span>
                  </div>

                  <form onSubmit={handleSaveCategory} className="category-form">
                    <label htmlFor="category-name">
                      {editingCategoryId ? 'Edit category' : 'New category'}
                    </label>

                    <input
                      id="category-name"
                      type="text"
                      placeholder="e.g. Starters"
                      value={categoryName}
                      onChange={e => setCategoryName(e.target.value)}
                      maxLength={60}
                      required
                    />

                    <div className="category-form-actions">
                      <button
                        className="primary-button"
                        type="submit"
                        disabled={categorySaving}
                      >
                        {categorySaving
                          ? 'Saving...'
                          : editingCategoryId
                            ? 'Save changes'
                            : '+ Add category'}
                      </button>

                      {editingCategoryId && (
                        <button
                          className="secondary-button"
                          type="button"
                          onClick={cancelEditCategory}
                        >
                          Cancel
                        </button>
                      )}
                    </div>

                    {categoryFormError && (
                      <p className="auth-error">{categoryFormError}</p>
                    )}
                  </form>

                  <div className="menu-column-scroll">
                    {menuLoading ? (
                      <p>Loading categories...</p>
                    ) : categories.length === 0 ? (
                      <div className="empty-menu">
                        <h3>No categories yet</h3>
                        <p>Create your first category above.</p>
                      </div>
                    ) : (
                      <div className="category-list">
                        {categories.map(category => (
                          <div className="category-row" key={category.id}>
                            <div className="category-row-info">
                              <strong>{category.name}</strong>
                              <span>
                                {menuItems.filter(
                                  item => item.category_id === category.id
                                ).length} dishes
                              </span>
                            </div>

                            <div className="category-actions">
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => startEditCategory(category)}
                              >
                                Edit
                              </button>

                              <button
                                type="button"
                                className="danger-button"
                                disabled={deletingId === category.id}
                                onClick={() => handleDeleteCategory(category)}
                              >
                                {deletingId === category.id ? '...' : '×'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* COLUMN 2: DISHES */}
                <div className="panel menu-panel menu-column menu-dishes-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Your dishes</h2>
                      <p>Saved menu items</p>
                    </div>
                    <span>{menuItems.length}</span>
                  </div>

                  <div className="menu-column-scroll">
                    {menuLoading ? (
                      <p>Loading dishes...</p>
                    ) : menuItems.length === 0 ? (
                      <div className="empty-menu">
                        <h3>No dishes yet</h3>
                        <p>Add your first dish using the editor.</p>
                      </div>
                    ) : (
                      <div className="dish-list">
                        {menuItems.map(item => {
                          const category = categories.find(
                            cat => cat.id === item.category_id
                          )

                          return (
                            <div
                              className={`dish-row ${
                                editingItemId === item.id
                                  ? 'dish-row-selected'
                                  : ''
                              }`}
                              key={item.id}
                            >
                              <div className="dish-row-info">
                                {item.image_url && (
                                  <img
                                    src={item.image_url}
                                    alt={item.name}
                                    loading="lazy"
                                    style={{
                                      width: '76px',
                                      height: '76px',
                                      objectFit: 'cover',
                                      borderRadius: '10px',
                                      marginBottom: '10px',
                                    }}
                                  />
                                )}

                                <div className="dish-name-line">
                                  <span
                                    className={
                                      item.is_vegetarian
                                        ? 'veg-icon'
                                        : 'nonveg-icon'
                                    }
                                  >
                                    {item.is_vegetarian ? 'V' : 'NV'}
                                  </span>

                                  <strong>{item.name}</strong>
                                </div>

                                <p>
                                  {item.description || 'No description added'}
                                </p>

                                <small>
                                  {category?.name || 'Uncategorised'} ·{' '}
                                  {item.status === 'active'
                                    ? 'Available'
                                    : item.status === 'sold_out'
                                      ? 'Sold out'
                                      : 'Archived'}
                                </small>
                              </div>

                              <div className="dish-prices">
                                <strong>
                                  ₹{(item.price_paise / 100).toFixed(2)}
                                </strong>

                                {item.half_price_paise !== null && (
                                  <span>
                                    Half: ₹
                                    {(item.half_price_paise / 100).toFixed(2)}
                                  </span>
                                )}
                              </div>

                              <div className="dish-actions">
                                <button
                                  type="button"
                                  className="secondary-button"
                                  onClick={() => startEditDish(item)}
                                >
                                  Edit
                                </button>

                                <button
                                  type="button"
                                  className="secondary-button"
                                  disabled={
                                    updatingStatusId === item.id ||
                                    item.status === 'archived'
                                  }
                                  onClick={() => handleToggleAvailability(item)}
                                >
                                  {updatingStatusId === item.id
                                    ? '...'
                                    : item.status === 'active'
                                      ? 'Sold out'
                                      : item.status === 'sold_out'
                                        ? 'Available'
                                        : 'Archived'}
                                </button>

                                <button
                                  type="button"
                                  className="danger-button"
                                  disabled={deletingId === item.id}
                                  onClick={() => handleDeleteDish(item)}
                                >
                                  {deletingId === item.id ? '...' : 'Delete'}
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* COLUMN 3: DISH EDITOR */}
                <div
                  className="panel menu-panel menu-column menu-editor-panel"
                  id="dish-form"
                >
                  <div className="panel-heading">
                    <div>
                      <h2>{editingItemId ? 'Edit dish' : 'Add a dish'}</h2>
                      <p>
                        {editingItemId
                          ? 'Update this menu item'
                          : 'Create a menu item'}
                      </p>
                    </div>

                    {editingItemId && (
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={resetDishForm}
                      >
                        Cancel
                      </button>
                    )}
                  </div>

                  <form className="dish-form" onSubmit={handleSaveMenuItem}>
                    <div className="dish-form-grid">
                      {/* IMAGE UPLOAD */}
                      <div className="dish-field dish-full">
                        <label htmlFor="item-image">Dish image</label>

                        <input
                          id="item-image"
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={handleImageChange}
                        />

                        <small>
                          JPG, PNG or WEBP · Maximum 5 MB
                        </small>

                        {imageUrl && (
                          <div style={{ marginTop: '12px' }}>
                            <img
                              src={imageUrl}
                              alt="Dish preview"
                              style={{
                                width: '100%',
                                maxWidth: '220px',
                                height: '140px',
                                objectFit: 'cover',
                                borderRadius: '12px',
                                display: 'block',
                              }}
                            />

                            <button
                              type="button"
                              className="danger-button"
                              style={{ marginTop: '8px' }}
                              onClick={() => {
                                setSelectedImage(null)
                                setImageUrl('')

                                const input = document.getElementById('item-image')
                                if (input) input.value = ''
                              }}
                            >
                              Remove image
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="dish-field dish-full">
                        <label htmlFor="item-name">Dish name *</label>
                        <input
                          id="item-name"
                          type="text"
                          placeholder="e.g. Paneer Tikka"
                          value={itemName}
                          onChange={e => setItemName(e.target.value)}
                          maxLength={120}
                          required
                        />
                      </div>

                      <div className="dish-field dish-full">
                        <label htmlFor="item-description">Description</label>
                        <textarea
                          id="item-description"
                          placeholder="Describe the dish and ingredients..."
                          value={itemDescription}
                          onChange={e => setItemDescription(e.target.value)}
                          rows={3}
                        />
                      </div>

                      <div className="dish-field dish-full">
                        <label htmlFor="item-category">Category</label>
                        <select
                          id="item-category"
                          value={itemCategoryId}
                          onChange={e => setItemCategoryId(e.target.value)}
                        >
                          <option value="">Uncategorised</option>

                          {categories.map(category => (
                            <option key={category.id} value={category.id}>
                              {category.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="dish-field">
                        <label htmlFor="item-price">Full price (₹) *</label>
                        <input
                          id="item-price"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="250"
                          value={itemPrice}
                          onChange={e => setItemPrice(e.target.value)}
                          required
                        />
                      </div>

                      <div className="dish-field">
                        <label htmlFor="half-price">Half price (₹)</label>
                        <input
                          id="half-price"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Optional"
                          value={halfPrice}
                          onChange={e => setHalfPrice(e.target.value)}
                        />
                      </div>

                      <div className="dish-field dish-full">
                        <label>Food preference</label>

                        <div className="choice-row">
                          <button
                            type="button"
                            className={`choice-button ${
                              isVegetarian ? 'selected' : ''
                            }`}
                            onClick={() => setIsVegetarian(true)}
                          >
                            <span className="veg-dot" />
                            Vegetarian
                          </button>

                          <button
                            type="button"
                            className={`choice-button ${
                              !isVegetarian ? 'selected' : ''
                            }`}
                            onClick={() => setIsVegetarian(false)}
                          >
                            <span className="nonveg-dot" />
                            Non-veg
                          </button>
                        </div>
                      </div>

                      <div className="dish-field dish-full">
                        <label htmlFor="item-status">Availability</label>
                        <select
                          id="item-status"
                          value={itemStatus}
                          onChange={e => setItemStatus(e.target.value)}
                        >
                          <option value="active">Available</option>
                          <option value="sold_out">Sold out</option>
                          <option value="archived">Archived</option>
                        </select>
                      </div>
                    </div>

                    {itemFormError && (
                      <p className="auth-error">{itemFormError}</p>
                    )}

                    <div className="dish-form-actions">
                      <button
                        className="primary-button"
                        type="submit"
                        disabled={itemSaving}
                      >
                        {itemSaving
                          ? 'Saving...'
                          : editingItemId
                            ? 'Save changes'
                            : '+ Save dish'}
                      </button>

                      {editingItemId && (
                        <button
                          className="secondary-button"
                          type="button"
                          onClick={resetDishForm}
                          disabled={itemSaving}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </form>
                </div>
              </section>
            </>
          ) : activeView === 'tables' ? (
            <Tables restaurant={restaurant} />
          ) : (
            <section className="welcome">
              <div>
                <p className="eyebrow">RESTAURANT MANAGEMENT</p>
                <h1>
                  {NAV_ITEMS.find(item => item.id === activeView)?.label ||
                    'Workspace'}
                </h1>
                <p>
                  This section is planned for a future development stage.
                </p>
              </div>

              <button
                className="secondary-button"
                onClick={() => navigateTo('overview')}
              >
                ← Back to overview
              </button>
            </section>
          )}

          <footer>
            © 2026 Restora. Made for better restaurant experiences.
          </footer>
        </div>
      </main>
    </div>
  )
}

// PUBLIC CUSTOMER MENU ROUTE
function App() {
  if (window.location.pathname === '/menu') {
    return <CustomerMenu />
  }

  return <DashboardApp />
}

export default App
