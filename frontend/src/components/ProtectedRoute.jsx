import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import DashboardLayoutAuth from '../pages/DashboardLayoutAuth.jsx'
import RestrictedAccess from '../pages/RestrictedAccess.jsx'
import '../pages/Auth.css'

/*
  Aturan akses:
  - Belum login sama sekali  -> diarahkan ke /login
  - Guest                    -> hanya halaman tanpa `memberOnly`
  - Akun terdaftar           -> semua halaman
*/
function ProtectedRoute({ children, memberOnly = false, feature = '' }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="auth-loading">
        <span className="auth-loading-spinner"></span>
        Memeriksa sesi...
      </div>
    )
  }

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname }}
      />
    )
  }

  if (memberOnly && user.isGuest) {
    return (
      <DashboardLayoutAuth>
        <RestrictedAccess feature={feature} />
      </DashboardLayoutAuth>
    )
  }

  return <DashboardLayoutAuth>{children}</DashboardLayoutAuth>
}

export default ProtectedRoute
