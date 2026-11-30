// ==========================================
// PANEL "TEMUAN & REKOMENDASI" (di bawah peta)
// ------------------------------------------
// File baru. Menampilkan temuan yang sudah dihitung oleh
// useSpatialFindings, plus unduhan laporan PDF dan CSV.
// ==========================================

import { useState } from 'react'
import { downloadFindingsCSV, downloadFindingsPDF } from './reportExport.js'
import './SpatialInsights.css'

export default function FindingsPanel({
  feature,
  geometryResult,
  accessibilityResult,
  landuseResult,
  facilityResult,
  findings,
  counts,
  basemap = 'osm'
}) {
  const [pdfLoading, setPdfLoading] = useState(false)
  const [filter, setFilter] = useState('semua')

  if (!feature) return null

  const visible =
    filter === 'semua'
      ? findings
      : findings.filter(item => item.severity === filter)

  const handlePDF = async () => {
    if (pdfLoading) return

    setPdfLoading(true)

    try {
      await downloadFindingsPDF({
        feature,
        geometryResult,
        accessibilityResult,
        landuseResult,
        facilityResult,
        findings,
        counts,
        basemap
      })
    } catch (error) {
      console.error('Unduh laporan PDF:', error)
      alert('Laporan PDF gagal dibuat. Silakan coba lagi.')
    } finally {
      setPdfLoading(false)
    }
  }

  const handleCSV = () => {
    try {
      downloadFindingsCSV({ feature, findings })
    } catch (error) {
      console.error('Unduh CSV temuan:', error)
      alert('CSV gagal dibuat. Silakan coba lagi.')
    }
  }

  return (
    <div className="si-card si-findings-card">
      <div className="si-card-head">
        <div>
          <span className="si-label">TEMUAN & REKOMENDASI</span>
          <h3>Ringkasan untuk persil terpilih</h3>
        </div>

        <div className="si-actions">
          <button
            type="button"
            className="si-button"
            onClick={handlePDF}
            disabled={pdfLoading}
          >
            {pdfLoading ? 'Menyiapkan...' : '↓ Laporan PDF'}
          </button>

          <button
            type="button"
            className="si-button si-button-ghost"
            onClick={handleCSV}
          >
            ↓ CSV
          </button>
        </div>
      </div>

      <div className="si-filters" role="tablist">
        {[
          ['semua', `Semua (${findings.length})`],
          ['penting', `Penting (${counts.penting})`],
          ['perhatian', `Perhatian (${counts.perhatian})`],
          ['informasi', `Informasi (${counts.informasi})`]
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            className={`si-filter ${filter === id ? 'active' : ''}`}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="si-findings">
        {visible.length === 0 && (
          <p className="si-empty">Tidak ada temuan pada kategori ini.</p>
        )}

        {visible.map(item => (
          <article
            key={item.id}
            className={`si-finding si-${item.severity}`}
          >
            <div className="si-finding-top">
              <span className="si-badge">{item.severityLabel}</span>
              <span className="si-module">{item.moduleLabel}</span>
            </div>

            <h4>{item.title}</h4>
            <p className="si-detail">{item.detail}</p>
            <p className="si-advice">
              <strong>Saran:</strong> {item.advice}
            </p>
          </article>
        ))}
      </div>

      <p className="si-note">
        Indikasi awal berbasis data spasial, bukan keputusan hukum atau
        tata ruang. Data RTRW/RDTR belum digunakan, sehingga kesesuaian
        tata ruang tidak dapat dinilai. Semua temuan perlu diverifikasi.
      </p>
    </div>
  )
}
