
import { Link, useLocation, useNavigate } from 'react-router-dom'
import './Dashboard.css'

function DashboardLayout({ children }) {
  const location = useLocation()
  const navigate = useNavigate()

  const menus = [
    { name: 'Dashboard', icon: '▦', path: '/dashboard' },
    { name: 'Peta Persil', icon: '⌖', path: '/peta-persil' },
    { name: 'Data Pertanahan', icon: '▤', path: '/data-pertanahan' },
    { name: 'Data Perpajakan', icon: '▧', path: '/data-perpajakan' },
    { name: 'Analisis Spasial', icon: '◈', path: '/analisis-spasial' }
  ]

  const activeMenu =
    menus.find((menu) => menu.path === location.pathname)?.name || ''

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
          {menus.map((menu) => (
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
              title={!menu.path ? 'Modul belum tersedia' : menu.name}
            >
              <span>{menu.icon}</span>
              {menu.name}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-help">
            <span>◈</span>
            <strong>LANDWISE</strong>
            <p>Sistem Informasi Pertanahan Terintegrasi</p>
          </div>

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

export default DashboardLayout
