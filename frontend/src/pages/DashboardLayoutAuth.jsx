import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import './Dashboard.css'
import './Auth.css'

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

function DashboardLayoutAuth({ children }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, isGuest, logout } = useAuth()

  const menus = [
    { name: 'Dashboard', icon: '▦', path: '/dashboard' },
    { name: 'Peta Persil', icon: '⌖', path: '/peta-persil' },
    { name: 'Data Pertanahan', icon: '▤', path: '/data-pertanahan', memberOnly: true },
    { name: 'Data Perpajakan', icon: '▧', path: '/data-perpajakan', memberOnly: true },
    { name: 'Analisis Spasial', icon: '◈', path: '/analisis-spasial', memberOnly: true }
  ]

  const activeMenu =
    menus.find((menu) => menu.path === location.pathname)?.name || ''

  const displayName = user?.displayName || 'Pengguna'

  const handleLogout = async () => {
    try {
      await logout()
    } finally {
      navigate('/', { replace: true })
    }
  }

  return (
    <div className="dashboard-layout">
      <aside className="dashboard-sidebar">

        <div className="dashboard-logo">
          <span className="dashboard-logo-icon">L</span>
          <div>
            <strong>LANDWISE</strong>
            <small>Land Information System</small>
          </div>
        </div>

        <div className="sidebar-label">MENU UTAMA</div>

        <nav className="sidebar-menu">
          {menus.map((menu) => {
            const locked = isGuest && menu.memberOnly

            return (
              <button
                key={menu.name}
                className={
                  activeMenu === menu.name
                    ? 'sidebar-link active'
                    : 'sidebar-link'
                }
                onClick={() => {
                  if (menu.path) navigate(menu.path)
                }}
                disabled={!menu.path}
                title={
                  locked
                    ? 'Perlu login untuk mengakses halaman ini'
                    : menu.name
                }
              >
                <span>{menu.icon}</span>
                {menu.name}
                {locked && (
                  <span className="sidebar-lock">
                    <LockIcon />
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-help">
            <span>◈</span>
            <strong>LANDWISE</strong>
            <p>Sistem Informasi Pertanahan Terintegrasi</p>
          </div>

          <div className="sidebar-user">
            <span className="sidebar-user-avatar">
              {displayName.charAt(0).toUpperCase()}
            </span>
            <div>
              <strong>{displayName}</strong>
              <small>
                {isGuest ? 'Guest · akses terbatas' : user?.email}
              </small>
            </div>
          </div>

          {isGuest ? (
            <Link to="/login" className="sidebar-auth-button">
              Masuk / Daftar
            </Link>
          ) : (
            <button
              type="button"
              className="sidebar-auth-button outline"
              onClick={handleLogout}
            >
              Keluar
            </button>
          )}

          <Link to="/" className="sidebar-logout">
            ↩ Kembali ke Beranda
          </Link>
        </div>

      </aside>

      <main className="dashboard-main">
        {children}
      </main>
    </div>
  )
}

export default DashboardLayoutAuth
