
import { useEffect, useState } from 'react'
import './DataPerpajakan.css'

const API_URL = import.meta.env.VITE_API_URL || 'https://landwise-api.vercel.app';
const CACHE_PREFIX = 'landwise_perpajakan_'
const CACHE_DURATION = 5 * 60 * 1000 // 5 menit

const getCache = key => {
  try {
    const cached = localStorage.getItem(key)
    if (!cached) return null

    const parsed = JSON.parse(cached)

    if (Date.now() - parsed.timestamp > CACHE_DURATION) {
      localStorage.removeItem(key)
      return null
    }

    return parsed.data
  } catch {
    return null
  }
}

const saveCache = (key, data) => {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        timestamp: Date.now(),
        data
      })
    )
  } catch (error) {
    console.error('Gagal menyimpan cache:', error)
  }
}

const getTaxCacheKey = (search, status, page) =>
  `${CACHE_PREFIX}page_${JSON.stringify({
    search,
    status,
    page
  })}`

function DataPerpajakan() {
  const initialCache = getCache(getTaxCacheKey('', '', 1))

const [data, setData] = useState(initialCache?.data || [])
const [total, setTotal] = useState(initialCache?.total || 0)
const [page, setPage] = useState(1)
const [totalPages, setTotalPages] = useState(
  Math.max(initialCache?.total_pages || 1, 1)
)
const [search, setSearch] = useState('')
const [status, setStatus] = useState('')
const [loading, setLoading] = useState(!initialCache)
const [refreshing, setRefreshing] = useState(false)
const [error, setError] = useState('')
const [selected, setSelected] = useState(null)

const [summary, setSummary] = useState(
  initialCache?.summary || {
    total_objek_pajak: 0,
    objek_lunas: 0,
    objek_belum_bayar: 0,
    total_njop: 0,
    total_pbb_terutang: 0
  }
)

  const formatNumber = value =>
    new Intl.NumberFormat('id-ID', {
      maximumFractionDigits: 2
    }).format(Number(value) || 0)

  const formatCurrency = value =>
    new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0
    }).format(Number(value) || 0)

  useEffect(() => {
  const controller = new AbortController()

  const cacheKey = getTaxCacheKey(search, status, page)
  const cached = getCache(cacheKey)

  if (cached) {
    setData(cached.data || [])
    setTotal(cached.total || 0)
    setTotalPages(Math.max(cached.total_pages || 1, 1))

    if (cached.summary) {
      setSummary(cached.summary)
    }
  }

  const fetchData = async () => {
    try {
      setLoading(!cached)
      setError('')

      const params = new URLSearchParams({
        q: search,
        status,
        page: String(page),
        page_size: '10'
      })

      const response = await fetch(
        `${API_URL}/tax-data?${params.toString()}`,
        { signal: controller.signal }
      )

      if (!response.ok) {
        throw new Error('Gagal mengambil data perpajakan')
      }

      const result = await response.json()

      if (result.status !== 'success') {
        throw new Error(
          result.message || 'Gagal mengambil data'
        )
      }

      const newData = {
        data: result.data || [],
        total: result.total || 0,
        total_pages: result.total_pages || 1,
        summary: result.summary || {
          total_objek_pajak: 0,
          objek_lunas: 0,
          objek_belum_bayar: 0,
          total_njop: 0,
          total_pbb_terutang: 0
        }
      }

      setData(newData.data)
      setTotal(newData.total)
      setTotalPages(Math.max(newData.total_pages, 1))
      setSummary(newData.summary)

      saveCache(cacheKey, newData)

    } catch (error) {
      if (error.name !== 'AbortError') {
        console.error('Data perpajakan:', error)

        if (!cached) {
          setError(
            'Data perpajakan gagal dimuat. Periksa koneksi API.'
          )
        }
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }

  fetchData()

  return () => controller.abort()
}, [search, status, page])

  const resetFilter = () => {
    setSearch('')
    setStatus('')
    setPage(1)
  }

  const statusClass = value => {
    const normalized = (value || '').trim().toUpperCase()

    if (normalized === 'LUNAS') return 'paid'
    if (normalized === 'BELUM BAYAR') return 'unpaid'
    return 'unknown'
  }

  const statusLabel = value => {
    if (!value || !value.trim()) return 'KOSONG'
    return value
  }

  const statusKosong = Math.max(
    0,
    Number(summary.total_objek_pajak || 0) -
    Number(summary.objek_lunas || 0) -
    Number(summary.objek_belum_bayar || 0)
  )

  return (
    <div className="tax-data-page">

      {/* HEADER */}
      <header className="tax-data-header">
        <div>
          <span className="tax-data-breadcrumb">
            LANDWISE / Data Perpajakan
          </span>

          <h1>Data Perpajakan</h1>

          <p>
            Inventarisasi dan penelusuran informasi objek pajak,
            nilai jual objek pajak, serta status pembayaran PBB.
          </p>
        </div>
      </header>

            {/* SUMMARY */}
      <section className="tax-data-summary">

        <article className="tax-summary-card">
          <div className="tax-summary-icon blue">▦</div>
          <span>Objek Pajak</span>
          <strong>
            {formatNumber(summary.total_objek_pajak)}
          </strong>
          <small>Total NOP unik</small>
        </article>

        <article className="tax-summary-card">
          <div className="tax-summary-icon green">✓</div>
          <span>Sudah Lunas</span>
          <strong>
            {formatNumber(summary.objek_lunas)}
          </strong>
          <small>Objek pajak berstatus lunas</small>
        </article>

        <article className="tax-summary-card">
          <div className="tax-summary-icon orange">◷</div>
          <span>Belum Bayar</span>
          <strong>
            {formatNumber(summary.objek_belum_bayar)}
          </strong>
          <small>Objek pajak belum dibayar</small>
        </article>

        <article className="tax-summary-card">
          <div className="tax-summary-icon gray">!</div>
          <span>Status Kosong</span>
          <strong>
            {formatNumber(statusKosong)}
          </strong>
          <small>Status pembayaran tidak tersedia</small>
        </article>

      </section>

      {/* TOTAL NJOP */}
      <section className="tax-njop-card">
        <div className="tax-njop-card-content">
          <span>Total Nilai Jual Objek Pajak</span>
          <strong>{formatCurrency(summary.total_njop)}</strong>
          <small>
            Akumulasi NJOP dari seluruh baris data, belum diduplikasi berdasarkan NOP.
          </small>
        </div>
      </section>

      {/* DATA PANEL */}
      <section className="tax-data-panel">

        <div className="tax-data-panel-heading">
          <div>
            <span>INVENTARISASI PERPAJAKAN</span>
            <h2>Daftar Data Perpajakan</h2>
            <p>
              Informasi nilai objek pajak dan status pembayaran PBB.
            </p>
          </div>
        </div>

        {/* FILTER */}
        <div className="tax-data-filters">

          <div className="tax-search-box">
            <span>⌕</span>
            <input
              type="text"
              placeholder="Cari NOP atau lokasi objek..."
              value={search}
              onChange={event => {
                setSearch(event.target.value)
                setPage(1)
              }}
            />
          </div>

          <select
            value={status}
            onChange={event => {
              setStatus(event.target.value)
              setPage(1)
            }}
          >
            <option value="">Semua Status</option>
            <option value="LUNAS">Lunas</option>
            <option value="BELUM BAYAR">Belum Bayar</option>
            <option value="KOSONG">Status Kosong</option>
          </select>

          <button
            className="tax-filter-reset"
            type="button"
            onClick={resetFilter}
          >
            Reset
          </button>

        </div>

        {error && (
          <div className="tax-data-error">
            {error}
          </div>
        )}

        {/* TABLE */}
        <div className="tax-data-table-wrapper">
          <table className="tax-data-table">

            <thead>
              <tr>
                <th>No.</th>
                <th>NOP</th>
                <th>Letak Objek Pajak</th>
                <th>Kode Zona</th>
                <th>NJOP Bumi</th>
                <th>NJOP Bangunan</th>
                <th>NJOP Total</th>
                <th>PBB Terutang</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>

            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="10" className="tax-table-message">
                    Memuat data perpajakan...
                  </td>
                </tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan="10" className="tax-table-message">
                    Tidak ada data perpajakan yang ditemukan.
                  </td>
                </tr>
              ) : (
                data.map((item, index) => (
                  <tr key={item.id}>
                    <td>{(page - 1) * 10 + index + 1}</td>

                    <td className="tax-table-nop">
                      {item.nop || '-'}
                    </td>

                    <td>{item.letak_objek || '-'}</td>
                    <td>{item.kode_zona || '-'}</td>
                    <td>{item.njop_bumi || '-'}</td>
                    <td>{item.njop_bangunan || '-'}</td>
                    <td className="tax-table-njop">
                      {item.njop_total || '-'}
                    </td>
                    <td>{item.pbb_terutang || '-'}</td>

                    <td>
                      <span className={`tax-status ${statusClass(item.status)}`}>
                        {statusLabel(item.status)}
                      </span>
                    </td>

                    <td>
                      <button
                        className="tax-detail-button"
                        type="button"
                        onClick={() => setSelected(item)}
                      >
                        Detail
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>

          </table>
        </div>

        {/* PAGINATION */}
        <div className="tax-data-pagination">
          <span>
            Halaman {page} dari {totalPages}
          </span>

          <div>
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage(current => current - 1)}
            >
              ← Sebelumnya
            </button>

            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage(current => current + 1)}
            >
              Selanjutnya →
            </button>
          </div>
        </div>

      </section>

      {/* DETAIL MODAL */}
      {selected && (
        <div
          className="tax-detail-overlay"
          onClick={() => setSelected(null)}
        >
          <div
            className="tax-detail-modal"
            onClick={event => event.stopPropagation()}
          >

            <div className="tax-detail-heading">
              <div>
                <span>INFORMASI OBJEK PAJAK</span>
                <h2>Detail Perpajakan</h2>
              </div>

              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Tutup detail"
              >
                ×
              </button>
            </div>

            <div className="tax-detail-nop">
              <small>Nomor Objek Pajak (NOP)</small>
              <strong>{selected.nop || '-'}</strong>
            </div>

            <div className="tax-detail-grid">

              <div>
                <small>Letak Objek Pajak</small>
                <strong>{selected.letak_objek || '-'}</strong>
              </div>

              <div>
                <small>Kode Zona</small>
                <strong>{selected.kode_zona || '-'}</strong>
              </div>

              <div>
                <small>NJOP Bumi</small>
                <strong>{selected.njop_bumi || '-'}</strong>
              </div>

              <div>
                <small>NJOP Bangunan</small>
                <strong>{selected.njop_bangunan || '-'}</strong>
              </div>

              <div>
                <small>NJOP Total</small>
                <strong>{selected.njop_total || '-'}</strong>
              </div>

              <div>
                <small>PBB Terutang</small>
                <strong>{selected.pbb_terutang || '-'}</strong>
              </div>

              <div>
                <small>Status Pembayaran</small>
                <strong>
                  <span className={`tax-status ${statusClass(selected.status)}`}>
                    {statusLabel(selected.status)}
                  </span>
                </strong>
              </div>

            </div>

          </div>
        </div>
      )}

    </div>
  )
}

export default DataPerpajakan
