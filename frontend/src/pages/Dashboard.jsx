import { useEffect, useState } from 'react'
import './Dashboard.css'
import LandIllustration from './LandIllustration'
import { useAuth } from '../context/AuthContext'

const API_URL = import.meta.env.VITE_API_URL || 'https://landwise-api.vercel.app';

function Dashboard() {
  const { user, isGuest } = useAuth()
  const displayName = user?.displayName || 'Pengguna'
  const CACHE_KEY = 'landwise_dashboard_statistics'

const [statistics, setStatistics] = useState(() => {
  try {
    const cached = localStorage.getItem(CACHE_KEY)
    return cached ? JSON.parse(cached) : null
  } catch {
    return null
  }
})

const [loading, setLoading] = useState(() => {
  return !localStorage.getItem(CACHE_KEY)
})

const [error, setError] = useState('')

  useEffect(() => {
  const fetchStatistics = async () => {
    try {
      setError('')

      const response = await fetch(
        `${API_URL}/dashboard/statistics`
      )

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }

      const result = await response.json()

      if (result.status !== 'success') {
        throw new Error(
          result.message || 'Gagal mengambil data dashboard'
        )
      }

      setStatistics(result.data)

      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify(result.data)
      )

    } catch (err) {
      console.error('Dashboard statistics:', err)

      if (!statistics) {
        setError('Data dashboard gagal dimuat.')
      }
    } finally {
      setLoading(false)
    }
  }

  fetchStatistics()
}, [])

  const formatNumber = value => {
    return new Intl.NumberFormat('id-ID', {
      maximumFractionDigits: 0
    }).format(value || 0)
  }

  const formatArea = value => {
    return new Intl.NumberFormat('id-ID', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value || 0)
  }

  return (
    <>
      <header className="dashboard-header">
        <div>
          <span className="dashboard-breadcrumb">
            LANDWISE / Dashboard
          </span>
          <h1>Dashboard</h1>
          <p>
            Selamat datang di pusat informasi pertanahan LANDWISE.
          </p>
        </div>

        <div className="dashboard-user">
        <div className="user-avatar">
            {displayName.charAt(0).toUpperCase()}
          </div>
          <div>
            <strong>{displayName}</strong>
            <small>{isGuest ? 'Pengunjung' : 'Pengguna Terdaftar'}</small>
          </div>
        </div>
      </header>

      <section className="dashboard-welcome">
        <div>
          <span>LAND INFORMATION & SPATIAL WEB SYSTEM</span>
          <h2>Selamat Datang di LANDWISE</h2>
          <p>
            Akses informasi pertanahan dan perpajakan dalam satu
            platform berbasis Sistem Informasi Geografis.
          </p>
        </div>
        <div className="welcome-symbol">⌖</div>
      </section>

      {error && (
        <div className="dashboard-error">
          {error} Pastikan backend LANDWISE sudah berjalan.
        </div>
      )}

      <section className="dashboard-stats">
        <article className="stat-card">
          <div className="stat-icon green">⌖</div>
          <span>Total Bidang Tanah</span>
          <strong>
            {loading
              ? '...'
              : statistics
                ? formatNumber(statistics.total_bidang)
                : '—'}
          </strong>
          <small>Data persil terdaftar</small>
        </article>

        <article className="stat-card">
          <div className="stat-icon blue">▤</div>
          <span>Total Luas Bidang</span>
          <strong>
            {loading
              ? '...'
              : statistics
                ? `${formatArea(statistics.total_luas_ha)} Ha`
                : '—'}
          </strong>
          <small>
            Akumulasi luas seluruh persil
          </small>
        </article>

        <article className="stat-card">
          <div className="stat-icon orange">▧</div>
          <span>Objek Pajak</span>
          <strong>
            {loading
              ? '...'
              : statistics
                ? formatNumber(statistics.total_objek_pajak)
                : '—'}
          </strong>
          <small>Jumlah NOP terdaftar</small>
        </article>

        <article className="stat-card">
          <div className="stat-icon purple">◈</div>
          <span>Status Pembayaran</span>
          <strong>
            {loading
              ? '...'
              : statistics
                ? `${formatNumber(statistics.objek_lunas)} Lunas`
                : '—'}
          </strong>
          <small>
            {loading
              ? 'Memuat informasi pembayaran...'
              : statistics
                ? `${formatNumber(statistics.objek_belum_lunas)} belum lunas`
                : 'Informasi pembayaran PBB'}
          </small>
        </article>
      </section>

      <section className="dashboard-content-grid">
        <div className="dashboard-panel map-panel about-landwise">
  <div className="panel-heading">
    <div>
      <span>TENTANG SISTEM</span>
      <h3>Mengenal LANDWISE</h3>
    </div>
    <span className="panel-tag">ABOUT</span>
  </div>

  <div className="about-main">
    <div className="about-logo">L</div>
    <div>
      <h2>LANDWISE</h2>
      <span>Land Information and Spatial Web System</span>
    </div>
  </div>

  <p className="about-description">
    LANDWISE merupakan sistem informasi pertanahan berbasis WebGIS
    yang mengintegrasikan data spasial bidang tanah dengan informasi
    pertanahan dan perpajakan. Sistem ini dikembangkan untuk
    mempermudah akses informasi, penelusuran data, serta mendukung
    analisis dan pengambilan keputusan di bidang pertanahan.
  </p>

  <div className="about-divider"></div>

  <div className="about-features">
    <div className="about-feature">
      <div className="about-feature-icon">⌖</div>
      <div>
        <strong>Informasi Pertanahan</strong>
        <p>Informasi lokasi dan karakteristik bidang tanah.</p>
      </div>
    </div>

    <div className="about-feature">
      <div className="about-feature-icon">▤</div>
      <div>
        <strong>Informasi Perpajakan</strong>
        <p>Informasi objek pajak dan status pembayaran PBB.</p>
      </div>
    </div>

    <div className="about-feature">
      <div className="about-feature-icon">◈</div>
      <div>
        <strong>Analisis Spasial</strong>
        <p>Analisis karakteristik dan kondisi bidang tanah.</p>
      </div>
    </div>

    <div className="about-feature">
      <div className="about-feature-icon">⌕</div>
      <div>
        <strong>Penelusuran Data</strong>
        <p>Pencarian dan identifikasi informasi persil.</p>
      </div>
    </div>
  </div>
</div>

        <LandIllustration />
      </section>

      <footer className="dashboard-footer">
        <span>
          © 2026 LANDWISE — Land Information and Spatial Web System
        </span>
        <span>Integrated Land Information Platform</span>
      </footer>
    </>
  )
}

export default Dashboard