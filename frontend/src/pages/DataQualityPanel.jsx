// ==========================================
// PANEL KUALITAS DATA & TOPOLOGI
// ------------------------------------------
// Menampilkan hasil GET /data-quality (backend/data_quality.py):
// kelengkapan atribut, validitas geometri, tumpang tindih persil,
// dan selisih luas geometri vs luas tercatat.
// Setiap pemeriksaan bisa gagal sendiri-sendiri, jadi tiap kartu
// menangani kondisi "tidak tersedia" secara terpisah.
// ==========================================

import { useCallback, useEffect, useState } from 'react'
import './DataQualityPanel.css'

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

const number = value =>
  new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(
    Number(value) || 0
  )

const decimal = (value, digits = 1) =>
  new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(Number(value) || 0)

// Kartu ringkasan: angka besar + status warna (ok / warn / bad / na)
function QualityCard({ label, value, note, tone = 'ok', children }) {
  return (
    <article className={`dq-card dq-${tone}`}>
      <span className="dq-card-label">{label}</span>
      <strong className="dq-card-value">{value}</strong>
      {note && <small className="dq-card-note">{note}</small>}
      {children}
    </article>
  )
}

// Daftar contoh yang bisa dibuka/ditutup
function Samples({ title, headers, rows }) {
  if (!rows || rows.length === 0) return null

  return (
    <details className="dq-samples">
      <summary>{title}</summary>

      <div className="dq-table-wrap">
        <table>
          <thead>
            <tr>
              {headers.map(header => (
                <th key={header}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

export default function DataQualityPanel() {
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async refresh => {
    try {
      setLoading(true)
      setError('')

      const response = await fetch(
        `${API_URL}/data-quality${refresh ? '?refresh=true' : ''}`
      )

      if (!response.ok) {
        throw new Error(
          response.status === 404
            ? 'endpoint /data-quality tidak ditemukan. Pastikan backend sudah memakai main.py dan data_quality.py terbaru, lalu restart uvicorn'
            : `server membalas HTTP ${response.status}`
        )
      }

      // Tetap ditampilkan walau sebagian/seluruh pemeriksaan gagal,
      // supaya alasan dari backend ikut terlihat di kartu.
      setResult(await response.json())
    } catch (err) {
      console.error('Data quality:', err)
      setError(
        err instanceof TypeError
          ? 'Tidak dapat terhubung ke backend. Pastikan uvicorn berjalan di 127.0.0.1:8000.'
          : `Hasil pemeriksaan kualitas data gagal dimuat: ${err.message}.`
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load(false)
  }, [load])

  const data = result?.data || {}
  const errors = result?.errors || {}
  const completeness = data.kelengkapan
  const geometry = data.geometri
  const overlap = data.tumpang_tindih
  const area = data.selisih_luas

  const total = completeness?.total ?? 0
  const geometryIssues = geometry
    ? geometry.geometri_kosong + geometry.geometri_tidak_valid
    : null

  return (
    <section className="dq-panel">
      <div className="dq-heading">
        <div>
          <span className="dq-eyebrow">KUALITAS DATA & TOPOLOGI</span>
          <h3>Pemeriksaan Otomatis Layer Persil</h3>
          <p>
            Dihitung langsung di PostGIS terhadap seluruh bidang tanah.
          </p>
        </div>

        <button
          type="button"
          className="dq-refresh"
          onClick={() => load(true)}
          disabled={loading}
        >
          {loading ? 'Memeriksa...' : '↻ Periksa ulang'}
        </button>
      </div>

      {error && <div className="dq-error">{error}</div>}

      {Object.keys(errors).length > 0 && (
        <div className="dq-error">
          <strong>Sebagian pemeriksaan gagal di backend:</strong>
          <ul>
            {Object.entries(errors).map(([name, message]) => (
              <li key={name}>
                <b>{name}</b>: {String(message).slice(0, 300)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {loading && !result && (
        <p className="dq-muted">Memeriksa topologi dan atribut...</p>
      )}

      {result && (
        <>
          <div className="dq-grid">
            <QualityCard
              label="Geometri Valid"
              value={
                geometry
                  ? `${number(total - geometryIssues)} / ${number(total)}`
                  : 'Tidak tersedia'
              }
              tone={
                !geometry ? 'na' : geometryIssues === 0 ? 'ok' : 'bad'
              }
              note={
                geometry
                  ? `${number(geometry.geometri_tidak_valid)} tidak valid, ${number(geometry.geometri_kosong)} kosong`
                  : errors.geometri
              }
            />

            <QualityCard
              label="Tumpang Tindih Persil"
              value={
                overlap
                  ? `${number(overlap.jumlah_pasangan)} pasang`
                  : 'Tidak tersedia'
              }
              tone={
                !overlap
                  ? 'na'
                  : overlap.jumlah_pasangan === 0
                    ? 'ok'
                    : 'warn'
              }
              note={
                overlap
                  ? `Irisan lebih dari ${decimal(overlap.min_irisan_m2, 0)} m²`
                  : errors.tumpang_tindih
              }
            />

            <QualityCard
              label="Selisih Luas ≥ 10%"
              value={
                area
                  ? `${number(area.perhatian)} persil`
                  : 'Tidak tersedia'
              }
              tone={
                !area ? 'na' : area.perhatian === 0 ? 'ok' : 'warn'
              }
              note={
                area
                  ? `${number(area.penting)} di atas 25% dari ${number(area.dibandingkan)} yang dibandingkan`
                  : errors.selisih_luas
              }
            />

            <QualityCard
              label="NOP Ganda"
              value={
                completeness
                  ? `${number(completeness.nop_ganda)} NOP`
                  : 'Tidak tersedia'
              }
              tone={
                !completeness
                  ? 'na'
                  : completeness.nop_ganda === 0
                    ? 'ok'
                    : 'warn'
              }
              note={
                completeness
                  ? 'NOP yang dipakai oleh lebih dari satu persil'
                  : errors.kelengkapan
              }
            />
          </div>

          {completeness && (
            <div className="dq-completeness">
              <span className="dq-eyebrow">KELENGKAPAN ATRIBUT</span>

              {completeness.fields.map(field => (
                <div className="dq-bar-row" key={field.field}>
                  <span>{field.label}</span>

                  <div className="dq-bar" aria-hidden="true">
                    <div
                      className={`dq-bar-fill ${
                        field.persen_terisi >= 95
                          ? 'ok'
                          : field.persen_terisi >= 80
                            ? 'warn'
                            : 'bad'
                      }`}
                      style={{ width: `${field.persen_terisi}%` }}
                    />
                  </div>

                  <strong>
                    {decimal(field.persen_terisi)}%
                    <small> ({number(field.kosong)} kosong)</small>
                  </strong>
                </div>
              ))}
            </div>
          )}

          <Samples
            title="Persil dengan selisih luas terbesar"
            headers={['NOP', 'Luas tercatat (m²)', 'Luas geometri (m²)', 'Selisih']}
            rows={(area?.contoh || [])
              .filter(item => item.selisih_persen >= area.ambang_perhatian_persen)
              .map(item => [
                item.nop || '-',
                decimal(item.luas_tercatat_m2, 0),
                decimal(item.luas_geometri_m2, 0),
                `${decimal(item.selisih_persen)}%`
              ])}
          />

          <Samples
            title="Pasangan persil yang tumpang tindih"
            headers={['NOP A', 'NOP B', 'Luas irisan (m²)']}
            rows={(overlap?.contoh || []).map(item => [
              item.nop_a || `id ${item.id_a}`,
              item.nop_b || `id ${item.id_b}`,
              decimal(item.luas_irisan_m2, 1)
            ])}
          />

          <Samples
            title="Geometri tidak valid"
            headers={['NOP', 'Alasan']}
            rows={(geometry?.contoh || []).map(item => [
              item.nop || `id ${item.id}`,
              item.alasan
            ])}
          />

          <p className="dq-note">
            Indikasi awal untuk membantu perbaikan data, bukan keputusan
            hukum. Selisih luas bisa berasal dari salah catat atau batas
            bidang yang perlu diukur ulang, dan perlu dicocokkan dengan
            dokumen.
          </p>
        </>
      )}
    </section>
  )
}
