import { Link, useLocation } from 'react-router-dom'
import './Auth.css'

function RestrictedAccess({ feature = 'halaman ini' }) {
  const location = useLocation()

  return (
    <div className="restricted-page">
      <div className="restricted-card">
        <div className="restricted-icon">
          <svg
            viewBox="0 0 24 24"
            width="26"
            height="26"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="4" y="11" width="16" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
        </div>

        <span className="restricted-eyebrow">AKSES TERBATAS</span>

        <h1>{feature} memerlukan akun</h1>

        <p>
          Anda sedang masuk sebagai Guest. Guest hanya dapat melihat
          Dashboard dan Peta Persil. Silakan masuk atau daftar untuk
          mengakses Data Pertanahan, Data Perpajakan, dan Analisis
          Spasial.
        </p>

        <div className="restricted-actions">
          <Link
            to="/login"
            state={{ from: location.pathname }}
            className="restricted-primary"
          >
            Masuk / Daftar <span>→</span>
          </Link>

          <Link to="/peta-persil" className="restricted-secondary">
            Buka Peta Persil
          </Link>
        </div>
      </div>
    </div>
  )
}

export default RestrictedAccess
