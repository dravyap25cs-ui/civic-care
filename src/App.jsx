

import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import './App.css'

function App() {
  const [user, setUser] = useState(null)
  const [role, setRole] = useState(null)
  const [complaints, setComplaints] = useState([])
  const [departments, setDepartments] = useState([])
  const [updatesByComplaint, setUpdatesByComplaint] = useState({})

  // Login and registration form
  const [authMode, setAuthMode] = useState('login')
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('Road Damage')
  const [description, setDescription] = useState('')
  const [location, setLocation] = useState('')
  const [latitude, setLatitude] = useState(null)
  const [longitude, setLongitude] = useState(null)
  const [photo, setPhoto] = useState(null)

  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null)
    })

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null)
        setRole(null)
      }
    )

    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (user) {
      loadProfile()
    } else {
      setRole(null)
      setComplaints([])
      setUpdatesByComplaint({})
    }
  }, [user])

  useEffect(() => {
    if (user && role) {
      loadComplaints()
      loadDepartments()
    }
  }, [user, role])

  async function loadProfile() {
    const { data, error } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (error) {
      setMessage('Unable to load your profile: ' + error.message)
      return
    }

    setRole(data.role)
  }

  async function loadDepartments() {
    const { data, error } = await supabase
      .from('departments')
      .select('*')
      .order('name')

    if (error) {
      setMessage('Unable to load departments: ' + error.message)
      return
    }

    setDepartments(data || [])
  }

  async function loadComplaints() {
    let query = supabase
      .from('complaints')
      .select('*')
      .order('created_at', { ascending: false })

    if (role !== 'admin') {
      query = query.eq('user_id', user.id)
    }

    const { data, error } = await query

    if (error) {
      setMessage('Unable to load complaints: ' + error.message)
      return
    }

    const complaintsWithPhotos = await Promise.all(
      (data || []).map(async (complaint) => {
        if (!complaint.image_url) return complaint

        const { data: signedData } = await supabase.storage
          .from('complaint-images')
          .createSignedUrl(complaint.image_url, 3600)

        return {
          ...complaint,
          photoUrl: signedData?.signedUrl
        }
      })
    )

    setComplaints(complaintsWithPhotos)

    await loadComplaintUpdates(data || [])
  }

  async function loadComplaintUpdates(complaintList) {
    if (complaintList.length === 0) {
      setUpdatesByComplaint({})
      return
    }

    const complaintIds = complaintList.map(c => c.id)

    const { data, error } = await supabase
      .from('complaint_updates')
      .select('*')
      .in('complaint_id', complaintIds)
      .order('created_at', { ascending: true })

    if (error) {
      setMessage('Unable to load complaint history: ' + error.message)
      return
    }

    const groupedUpdates = {}

    ;(data || []).forEach(update => {
      if (!groupedUpdates[update.complaint_id]) {
        groupedUpdates[update.complaint_id] = []
      }

      groupedUpdates[update.complaint_id].push(update)
    })

    setUpdatesByComplaint(groupedUpdates)
  }

  function detectLocation() {
    if (!navigator.geolocation) {
      setMessage('Location detection is not supported by your browser.')
      return
    }

    setMessage('Detecting your location...')

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude
        const lng = position.coords.longitude

        setLatitude(lat)
        setLongitude(lng)
        setLocation(`Latitude: ${lat}, Longitude: ${lng}`)
        setMessage('Location detected successfully!')
      },
      () => {
        setMessage('Unable to detect location. Please allow location access.')
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0
      }
    )
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setLoading(true)
    setMessage('')

    if (photo && !photo.type.startsWith('image/')) {
      setMessage('Please select an image file.')
      setLoading(false)
      return
    }

    if (photo && photo.size > 5 * 1024 * 1024) {
      setMessage('Photo size must be less than 5 MB.')
      setLoading(false)
      return
    }

    let imagePath = null

    if (photo) {
      const safeName = photo.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      imagePath = `${user.id}/${Date.now()}-${safeName}`

      const { error: uploadError } = await supabase.storage
        .from('complaint-images')
        .upload(imagePath, photo)

      if (uploadError) {
        setMessage('Photo upload failed: ' + uploadError.message)
        setLoading(false)
        return
      }
    }

    const { error } = await supabase.from('complaints').insert({
      user_id: user.id,
      title,
      category,
      description,
      location,
      latitude,
      longitude,
      image_url: imagePath
    })

    if (error) {
      setMessage('Complaint submission failed: ' + error.message)
    } else {
      setMessage('Your complaint has been submitted successfully!')

      setTitle('')
      setCategory('Road Damage')
      setDescription('')
      setLocation('')
      setLatitude(null)
      setLongitude(null)
      setPhoto(null)

      const fileInput = document.getElementById('complaint-photo')
      if (fileInput) fileInput.value = ''

      await loadComplaints()
    }

    setLoading(false)
  }

  async function updateComplaint(id, updates) {
    setMessage('')

    const existingComplaint = complaints.find(c => c.id === id)

    const statusChanged =
      updates.status &&
      existingComplaint &&
      updates.status !== existingComplaint.status

    const { error } = await supabase
      .from('complaints')
      .update(updates)
      .eq('id', id)

    if (error) {
      setMessage('Update failed: ' + error.message)
      return
    }

    if (statusChanged) {
      const oldStatus = existingComplaint.status
      const newStatus = updates.status

      const { error: historyError } = await supabase
        .from('complaint_updates')
        .insert({
          complaint_id: id,
          updated_by: user.id,
          status: newStatus,
          message: `Status changed from ${oldStatus} to ${newStatus}.`
        })

      if (historyError) {
        setMessage(
          'Status was updated, but history could not be saved: ' +
          historyError.message
        )
        await loadComplaints()
        return
      }

      setMessage('Complaint status and history updated successfully!')
    } else {
      setMessage('Complaint updated successfully!')
    }

    await loadComplaints()
  }

  // DELETE COMPLAINT (ADMIN ONLY)
  async function deleteComplaint(id) {
    if (role !== 'admin') {
      setMessage('Only administrators can delete complaints.')
      return
    }

    const confirmed = window.confirm(
      'Are you sure you want to delete this complaint? Its status history and uploaded photo will also be deleted. This action cannot be undone.'
    )

    if (!confirmed) return

    setMessage('Deleting complaint...')

    const complaint = complaints.find(c => c.id === id)

    if (complaint?.image_url) {
      const { error: photoError } = await supabase.storage
        .from('complaint-images')
        .remove([complaint.image_url])

      if (photoError) {
        setMessage('Could not delete complaint photo: ' + photoError.message)
        return
      }
    }

    const { error } = await supabase
      .from('complaints')
      .delete()
      .eq('id', id)

    if (error) {
      setMessage('Complaint deletion failed: ' + error.message)
      return
    }

    setMessage('Complaint deleted successfully!')

    await loadComplaints()
  }

  async function handleLogout() {
    await supabase.auth.signOut()
    setMessage('')
  }

  // LOGIN AND REGISTRATION
  async function handleAuthSubmit(e) {
    e.preventDefault()
    setLoading(true)
    setMessage('')

    try {
      if (authMode === 'register') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              full_name: fullName.trim(),
              phone: phone.trim()
            }
          }
        })

        if (error) throw error

        if (data.session) {
          setMessage('Registration successful! You are now logged in.')
        } else {
          setMessage(
            'Registration successful! Please check your email to confirm your account, then log in.'
          )
          setAuthMode('login')
          setPassword('')
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password
        })

        if (error) throw error

        setMessage('Login successful!')
      }
    } catch (error) {
      setMessage(error.message || 'Authentication failed. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  function renderHistory(complaintId) {
    const history = updatesByComplaint[complaintId] || []

    return (
      <div className="complaint-history" style={{ marginTop: '18px' }}>
        <h4>Complaint Status History</h4>

        {history.length === 0 ? (
          <p>No status updates recorded yet.</p>
        ) : (
          history.map(update => (
            <div
              key={update.id}
              className="history-item"
              style={{
                borderLeft: '3px solid #3b82f6',
                paddingLeft: '12px',
                marginBottom: '14px'
              }}
            >
              <p>
                <strong>Status:</strong> {update.status}
              </p>

              <p>{update.message}</p>

              <small>
                {new Date(update.created_at).toLocaleString()}
              </small>
            </div>
          ))
        )}
      </div>
    )
  }

  // LOGIN SCREEN
  if (!user) {
    return (
      <div
        className="auth-container"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          boxSizing: 'border-box'
        }}
      >
        <div
          className="auth-card"
          style={{
            width: '100%',
            maxWidth: '420px',
            padding: '32px',
            borderRadius: '18px',
            background: '#111318',
            border: '1px solid #292d36',
            boxSizing: 'border-box'
          }}
        >
          <h1 style={{ textAlign: 'center', margin: '0 0 8px' }}>
            CivicCare
          </h1>

          <p style={{
            textAlign: 'center',
            color: '#a1a1aa',
            marginBottom: '28px'
          }}>
            {authMode === 'login'
              ? 'Log in to report and track civic issues.'
              : 'Create an account to get started.'}
          </p>

          <form
            onSubmit={handleAuthSubmit}
            style={{ display: 'grid', gap: '14px' }}
          >
            {authMode === 'register' && (
              <>
                <label htmlFor="auth-full-name">Full name</label>
                <input
                  id="auth-full-name"
                  type="text"
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  autoComplete="name"
                  required
                />

                <label htmlFor="auth-phone">Phone number</label>
                <input
                  id="auth-phone"
                  type="tel"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="Enter your phone number"
                  autoComplete="tel"
                  required
                />
              </>
            )}

            <label htmlFor="auth-email">Email address</label>
            <input
              id="auth-email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="Enter your email"
              autoComplete="email"
              required
            />

            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="Enter your password"
              autoComplete={
                authMode === 'login'
                  ? 'current-password'
                  : 'new-password'
              }
              minLength={6}
              required
            />

            <button
              type="submit"
              disabled={loading}
              style={{ marginTop: '8px' }}
            >
              {loading
                ? 'Please wait...'
                : authMode === 'login'
                  ? 'Log In'
                  : 'Create Account'}
            </button>
          </form>

          {message && (
            <p
              className="form-message"
              role="status"
              style={{ marginTop: '18px' }}
            >
              {message}
            </p>
          )}

          <p style={{
            textAlign: 'center',
            marginTop: '22px',
            color: '#a1a1aa'
          }}>
            {authMode === 'login'
              ? "Don't have an account? "
              : 'Already have an account? '}

            <button
              type="button"
              onClick={() => {
                setAuthMode(authMode === 'login' ? 'register' : 'login')
                setMessage('')
              }}
              style={{
                background: 'none',
                border: 'none',
                color: '#60a5fa',
                padding: 0,
                cursor: 'pointer',
                font: 'inherit',
                fontWeight: 600
              }}
            >
              {authMode === 'login' ? 'Register' : 'Log in'}
            </button>
          </p>
        </div>
      </div>
    )
  }

  if (!role) {
    return (
      <div className="citizen-dashboard">
        <h2>Loading CivicCare...</h2>
        {message && <p>{message}</p>}
      </div>
    )
  }

  // ADMIN DASHBOARD
  if (role === 'admin') {
    const submitted = complaints.filter(c => c.status === 'submitted').length
    const pending = complaints.filter(c => c.status === 'pending').length
    const inProgress = complaints.filter(c => c.status === 'in progress').length
    const resolved = complaints.filter(c => c.status === 'resolved').length

    return (
      <div className="citizen-dashboard">
        <header className="dashboard-header">
          <div>
            <h1>CivicCare Admin</h1>
            <p>Manage and monitor civic complaints.</p>
          </div>
          <button onClick={handleLogout}>Logout</button>
        </header>

        <h2>Administrator Dashboard</h2>

        <section className="dashboard-stats">
          <div className="stat-card">
            <h3>Total Complaints</h3>
            <p>{complaints.length}</p>
          </div>

          <div className="stat-card">
            <h3>Submitted</h3>
            <p>{submitted}</p>
          </div>

          <div className="stat-card">
            <h3>Pending</h3>
            <p>{pending}</p>
          </div>

          <div className="stat-card">
            <h3>In Progress</h3>
            <p>{inProgress}</p>
          </div>

          <div className="stat-card">
            <h3>Resolved</h3>
            <p>{resolved}</p>
          </div>
        </section>

        {message && <p className="form-message">{message}</p>}

        <section className="complaints-section">
          <h2>All Citizen Complaints</h2>

          {complaints.length === 0 ? (
            <p>No complaints have been submitted yet.</p>
          ) : (
            complaints.map(complaint => (
              <div className="complaint-card" key={complaint.id}>
                <h3>{complaint.title}</h3>

                <p>
                  <strong>Category:</strong> {complaint.category}
                </p>

                <p>
                  <strong>Description:</strong> {complaint.description}
                </p>

                <p>
                  <strong>Location:</strong> {complaint.location}
                </p>

                <p>
                  <strong>Citizen ID:</strong> {complaint.user_id}
                </p>

                <p>
                  <strong>Status:</strong> {complaint.status}
                </p>

                {complaint.latitude !== null &&
                  complaint.longitude !== null && (
                    <p>
                      <strong>Coordinates:</strong>{' '}
                      {complaint.latitude}, {complaint.longitude}
                    </p>
                  )}

                {complaint.photoUrl && (
                  <img
                    src={complaint.photoUrl}
                    alt="Complaint"
                    style={{
                      width: '200px',
                      maxWidth: '100%',
                      borderRadius: '10px',
                      marginTop: '10px'
                    }}
                  />
                )}

                <div style={{ marginTop: '15px' }}>
                  <label>Assign Department</label>

                  <select
                    value={complaint.department_id || ''}
                    onChange={e =>
                      updateComplaint(complaint.id, {
                        department_id: e.target.value || null
                      })
                    }
                  >
                    <option value="">Select Department</option>

                    {departments.map(department => (
                      <option
                        key={department.id}
                        value={department.id}
                      >
                        {department.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ marginTop: '15px' }}>
                  <label>Update Complaint Status</label>

                  <select
                    value={complaint.status}
                    onChange={e =>
                      updateComplaint(complaint.id, {
                        status: e.target.value,
                        updated_at: new Date().toISOString()
                      })
                    }
                  >
                    <option value="submitted">Submitted</option>
                    <option value="pending">Pending</option>
                    <option value="in progress">In Progress</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </div>

                {renderHistory(complaint.id)}

                <button
                  onClick={() => deleteComplaint(complaint.id)}
                  style={{
                    marginTop: '18px',
                    backgroundColor: '#dc2626',
                    color: 'white',
                    border: 'none',
                    padding: '10px 18px',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontWeight: 'bold'
                  }}
                >
                  Delete Complaint
                </button>
              </div>
            ))
          )}
        </section>
      </div>
    )
  }

  // CITIZEN DASHBOARD
  return (
    <div className="citizen-dashboard">
      <header className="dashboard-header">
        <div>
          <h1>CivicCare</h1>
          <p>Making our city better, together.</p>
        </div>
        <button onClick={handleLogout}>Logout</button>
      </header>

      <section className="dashboard-stats">
        <div className="stat-card">
          <h3>Total Complaints</h3>
          <p>{complaints.length}</p>
        </div>

        <div className="stat-card">
          <h3>In Progress</h3>
          <p>{complaints.filter(c => c.status === 'in progress').length}</p>
        </div>

        <div className="stat-card">
          <h3>Resolved</h3>
          <p>{complaints.filter(c => c.status === 'resolved').length}</p>
        </div>
      </section>

      <section className="complaint-form-card">
        <h2>Report a Civic Issue</h2>
        <p>Tell us about a problem in your neighbourhood.</p>

        <form onSubmit={handleSubmit}>
          <label>Complaint Title</label>
          <input
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="e.g. Large pothole near my street"
            required
          />

          <label>Category</label>
          <select
            value={category}
            onChange={e => setCategory(e.target.value)}
          >
            <option>Road Damage</option>
            <option>Water Supply</option>
            <option>Garbage Collection</option>
            <option>Drainage and Sewage</option>
            <option>Broken Streetlights</option>
            <option>Illegal Dumping</option>
            <option>Tree Cutting</option>
            <option>Encroachment</option>
            <option>Other</option>
          </select>

          <label>Description</label>
          <textarea
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Describe the issue..."
            required
          />

          <label>Location</label>
          <input
            value={location}
            onChange={e => {
              setLocation(e.target.value)
              setLatitude(null)
              setLongitude(null)
            }}
            placeholder="Enter the issue location"
            required
          />

          <button type="button" onClick={detectLocation}>
            Detect My Location
          </button>

          {latitude !== null && longitude !== null && (
            <p>
              Location detected successfully!
              <br />
              Latitude: {latitude}
              <br />
              Longitude: {longitude}
            </p>
          )}

          <label>Upload Complaint Photo (Optional)</label>
          <input
            id="complaint-photo"
            type="file"
            accept="image/*"
            onChange={e => setPhoto(e.target.files?.[0] || null)}
          />

          <small>Choose an image up to 5 MB.</small>

          {photo && <p>Selected photo: {photo.name}</p>}

          <button type="submit" disabled={loading}>
            {loading ? 'Submitting...' : 'Submit Complaint'}
          </button>
        </form>

        {message && <p className="form-message">{message}</p>}
      </section>

      <section className="complaints-section">
        <h2>My Complaints</h2>

        {complaints.length === 0 ? (
          <p>No complaints submitted yet.</p>
        ) : (
          complaints.map(complaint => (
            <div className="complaint-card" key={complaint.id}>
              <h3>{complaint.title}</h3>

              <p>
                <strong>Category:</strong> {complaint.category}
              </p>

              <p>
                <strong>Location:</strong> {complaint.location}
              </p>

              <p>{complaint.description}</p>

              <p>
                <strong>Status:</strong> {complaint.status}
              </p>

              {complaint.department_id && (
                <p>
                  <strong>Department:</strong>{' '}
                  {departments.find(d => d.id === complaint.department_id)?.name || 'Assigned'}
                </p>
              )}

              {complaint.photoUrl && (
                <img
                  src={complaint.photoUrl}
                  alt="Complaint"
                  style={{
                    width: '200px',
                    maxWidth: '100%',
                    borderRadius: '10px',
                    marginTop: '10px'
                  }}
                />
              )}

              {renderHistory(complaint.id)}
            </div>
          ))
        )}
      </section>
    </div>
  )
}

export default App
