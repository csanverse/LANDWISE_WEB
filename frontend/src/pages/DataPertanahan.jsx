
import { useEffect, useState } from 'react'
import './DataPertanahan.css'

const API_URL = import.meta.env.VITE_API_URL || 'https://landwise-api.vercel.app';
const CACHE_PREFIX = 'landwise_pertanahan_'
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

function DataPertanahan() {
  const [data, setData] = useState(() =>
  getCache(`${CACHE_PREFIX}page_${JSON.stringify({
    search: '',
    penggunaan: '',
    status: '',
    page: 1
  })}`)?.data || []
)
summary
const [total, setTotal] = useState(() =>
  getCache(`${CACHE_PREFIX}page_${JSON.stringify({
    search: '',
    penggunaan: '',
    status: '',
    page: 1
  })}`)?.total || 0
)

const [page, setPage] = useState(1)
const [totalPages, setTotalPages] = useState(1)
const [search, setSearch] = useState('')
const [penggunaan, setPenggunaan] = useState('')
const [status, setStatus] = useState('')

const [loading, setLoading] = useState(() => {
  const cached = getCache(`${CACHE_PREFIX}page_${JSON.stringify({
    search: '',
    penggunaan: '',
    status: '',
    page: 1
  })}`)
  return !cached
})

const [error, setError] = useState('')
const [selected, setSelected] = useState(null)

  const [summary, setSummary] = useState(() =>
  getCache(`${CACHE_PREFIX}summary`) || {
    total_bidang: 0,
    total_luas_ha: 0,
    total_objek_pajak: 0,
    status_hak: null
  }
)

  useEffect(() => {
  const fetchSummary = async () => {
    try {
      const response = await fetch(
        `${API_URL}/dashboard/statistics`
      )

      if (!response.ok) {
        throw new Error('Gagal mengambil statistik')
      }

      const result = await response.json()

      if (result.status === 'success') {
        setSummary(result.data)
        saveCache(`${CACHE_PREFIX}summary`, result.data)
      }
    } catch (error) {
      console.error('Statistik pertanahan:', error)
    }
  }

  fetchSummary()
}, [])

  useEffect(() => {
  const controller = new AbortController()

  const cacheKey = `${CACHE_PREFIX}page_${JSON.stringify({
    search,
    penggunaan,
    status,
    page
  })}`

  const cached = getCache(cacheKey)

  if (cached) {
    setData(cached.data || [])
    setTotal(cached.total || 0)
    setTotalPages(Math.max(cached.total_pages || 1, 1))
  }

  const fetchData = async () => {
    try {
      setLoading(!cached)
      setError('')

      const params = new URLSearchParams({
        q: search,
        penggunaan,
        status,
        page: String(page),
        page_size: '10'
      })

      const response = await fetch(
        `${API_URL}/land-data?${params.toString()}`,
        { signal: controller.signal }
      )

      if (!response.ok) {
        throw new Error('Gagal mengambil data')
      }

      const result = await response.json()

      if (result.status !== 'success') {
        throw new Error(result.message || 'Gagal mengambil data')
      }

      setData(result.data)
      setTotal(result.total)
      setTotalPages(Math.max(result.total_pages, 1))

      saveCache(cacheKey, {
        data: result.data,
        total: result.total,
        total_pages: result.total_pages
      })

    } catch (error) {
      if (error.name !== 'AbortError') {
        console.error(error)

        if (!cached) {
          setError('Data pertanahan gagal dimuat. Periksa koneksi API.')
        }
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
      }
    }
  }

  fetchData()

  return () => controller.abort()
}, [search, penggunaan, status, page])

  const formatNumber = value =>
    new Intl.NumberFormat('id-ID', {
      maximumFractionDigits: 2
    }).format(Number(value) || 0)

  const formatArea = value => {
    if (!value) return '-'
    return String(value)
  }

  const resetFilter = () => {
    setSearch('')
    setPenggunaan('')
    setStatus('')
    setPage(1)
  }

  return (
    <div className="land-data-page">
      <header className="land-data-header">
        <div>
          <span className="land-data-breadcrumb">
            LANDWISE / Data Pertanahan
          </span>
          <h1>Data Pertanahan</h1>
          <p>
            Inventarisasi dan penelusuran informasi bidang tanah.
          </p>
        </div>
      </header>

            <section className="land-data-summary">
        <article className="land-summary-card">
          <div className="land-summary-head">
            <div className="land-summary-icon green">⌖</div>
            <span>Total Bidang Tanah</span>
          </div>

          <div className="land-summary-body">
            <strong>{formatNumber(summary.total_bidang)}</strong>
            <small>Persil terdaftar</small>
          </div>
        </article>

        <article className="land-summary-card">
          <div className="land-summary-head">
            <div className="land-summary-icon blue">▤</div>
            <span>Total Luas Bidang</span>
          </div>

          <div className="land-summary-body">
            <strong>{formatNumber(summary.total_luas_ha)} Ha</strong>
            <small>Akumulasi luas persil</small>
          </div>
        </article>

        <article className="land-summary-card">
          <div className="land-summary-head">
            <div className="land-summary-icon orange">▧</div>
            <span>Objek Pajak</span>
          </div>

          <div className="land-summary-body">
            <strong>{formatNumber(summary.total_objek_pajak)}</strong>
            <small>NOP terdaftar</small>
          </div>
        </article>

        <article className="land-summary-card">
          <div className="land-summary-head">
            <div className="land-summary-icon blue">▤</div>
            <span>Jumlah Persil Berdasarkan Status Hak</span>
          </div>

          <div className="land-status-summary">
            <div>
              <small>Hak Milik</small>
              <strong>
                {summary.status_hak
                  ? formatNumber(summary.status_hak.hak_milik)
                  : '-'}
              </strong>
            </div>
            <div>
              <small>Hak Pakai</small>
              <strong>
                {summary.status_hak
                  ? formatNumber(summary.status_hak.hak_pakai)
                  : '-'}
              </strong>
            </div>
            <div>
              <small>Hak Pengelolaan</small>
              <strong>
                {summary.status_hak
                  ? formatNumber(summary.status_hak.hak_pengelolaan)
                  : '-'}
              </strong>
            </div>
            <div>
              <small>Belum Teridentifikasi</small>
              <strong>
                {summary.status_hak
                  ? formatNumber(summary.status_hak.belum_teridentifikasi)
                  : '-'}
              </strong>
            </div>
          </div>
        </article>
      </section>

      <section className="land-data-panel">
        <div className="land-data-panel-heading">
          <div>
            <span>INVENTARISASI PERTANAHAN</span>
            <h2>Daftar Bidang Tanah</h2>
            <p>Data persil yang tersimpan dalam basis data LANDWISE.</p>
          </div>
        </div>

        <div className="land-data-filters">
          <div className="land-search-box">
            <span>⌕</span>
            <input
              type="text"
              placeholder="Cari NOP atau letak objek..."
              value={search}
              onChange={event => {
                setSearch(event.target.value)
                setPage(1)
              }}
            />
          </div>

          <select
            value={penggunaan}
            onChange={event => {
              setPenggunaan(event.target.value)
              setPage(1)
            }}
          >
            <option value="">Semua Penggunaan Tanah</option>
            <option value="TANAH KOSONG">Tanah Kosong</option>
            <option value="TANAH + BANGUNAN">Tanah + Bangunan</option>
            <option value="LAHAN PERTANIAN">Lahan Pertanian</option>
            <option value="FASILITAS UMUM">Fasilitas Umum</option>
          </select>

          <select
            value={status}
            onChange={event => {
              setStatus(event.target.value)
              setPage(1)
            }}
          >
            <option value="">Semua Status</option>
            <option value="LUNAS">Lunas</option>
            <option value="BELUM BAYAR">Belum Lunas</option>
          </select>

          <button
            className="land-filter-reset"
            onClick={resetFilter}
            type="button"
          >
            Reset
          </button>
        </div>

        {error && <div className="land-data-error">{error}</div>}

        <div className="land-data-table-wrapper">
          <table className="land-data-table">
            <thead>
              <tr>
                <th>No.</th>
                <th>NOP</th>
                <th>Status Hak</th>
                <th>Letak Objek</th>
                <th>Luas Tanah</th>
                <th>Luas Bangunan</th>
                <th>Penggunaan Tanah</th>
                <th>Kode Zona</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>

            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="10" className="land-table-message">
                    Memuat data pertanahan...
                  </td>
                </tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan="10" className="land-table-message">
                    Tidak ada data persil yang ditemukan.
                  </td>
                </tr>
              ) : (
                data.map((item, index) => (
                  <tr key={item.id}>
                    <td>{(page - 1) * 10 + index + 1}</td>

                    <td className="land-table-nop">
                      {item.nop || '-'}
                    </td>

                    <td>{item.status_hak || '-'}</td>
                    <td>{item.letak_objek || '-'}</td>
                    <td>{formatArea(item.luas_tanah)}</td>
                    <td>{formatArea(item.luas_bangunan)}</td>
                    <td>{item.penggunaan_tanah || '-'}</td>
                    <td>{item.kode_zona || '-'}</td>

                    <td>
                      <span className={`land-status ${
                        (item.status || '').toUpperCase() === 'LUNAS'
                          ? 'paid'
                          : 'unpaid'
                      }`}>
                        {item.status || 'Tidak diketahui'}
                      </span>
                    </td>

                    <td>
                      <button
                        className="land-detail-button"
                        onClick={() => setSelected(item)}
                        type="button"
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

        <div className="land-data-pagination">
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

      {selected && (
        <div
          className="land-detail-overlay"
          onClick={() => setSelected(null)}
        >
          <div
            className="land-detail-modal"
            onClick={event => event.stopPropagation()}
          >
            <div className="land-detail-heading">
              <div>
                <span>INFORMASI BIDANG TANAH</span>
                <h2>Detail Persil</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Tutup detail"
              >
                ×
              </button>
            </div>

            <div className="land-detail-nop">
              <small>Nomor Objek Pajak (NOP)</small>
              <strong>{selected.nop || '-'}</strong>
            </div>

            <div className="land-detail-grid">
              <div>
                <small>Status Hak</small>
                <strong>{selected.status_hak || '-'}</strong>
              </div>

              <div>
                <small>Letak Objek</small>
                <strong>{selected.letak_objek || '-'}</strong>
              </div>

              <div>
                <small>Luas Tanah</small>
                <strong>{selected.luas_tanah || '-'}</strong>
              </div>

              <div>
                <small>Luas Bangunan</small>
                <strong>{selected.luas_bangunan || '-'}</strong>
              </div>

              <div>
                <small>Penggunaan Tanah</small>
                <strong>{selected.penggunaan_tanah || '-'}</strong>
              </div>

              <div>
                <small>Penggunaan Bangunan</small>
                <strong>{selected.penggunaan_bangunan || '-'}</strong>
              </div>

              <div>
                <small>Kode Zona</small>
                <strong>{selected.kode_zona || '-'}</strong>
              </div>

              <div>
                <small>NJOP Total</small>
                <strong>{selected.njop_total || '-'}</strong>
              </div>

              <div>
                <small>Status Pembayaran</small>
                <strong>{selected.status || '-'}</strong>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default DataPertanahan
