// ==========================================
// EKSPOR LAPORAN: PDF & CSV
// ------------------------------------------
// File baru. Memakai jsPDF yang sudah dipakai PetaPersil.jsx.
// Font bawaan jsPDF (helvetica) hanya mendukung karakter Latin dasar,
// jadi teks di sini sengaja menghindari simbol khusus (→, ≥, dll).
// ==========================================

import { jsPDF } from 'jspdf'
import { getAttr, parseAreaValue } from './findingsEngine.js'
import { renderParcelMapImage } from './parcelMapImage.js'

const DISCLAIMER =
  'Laporan ini merupakan INDIKASI AWAL berbasis data spasial, bukan keputusan hukum, ' +
  'keputusan tata ruang, atau pengganti pengukuran/verifikasi resmi. Data RTRW/RDTR belum ' +
  'digunakan, sehingga kesesuaian tata ruang tidak dapat dinilai. Semua temuan perlu ' +
  'diverifikasi ke Kantor Pertanahan, perangkat desa/kelurahan, atau pihak berwenang.'

const SEVERITY_COLOR = {
  penting: [192, 57, 43],
  perhatian: [201, 135, 62],
  informasi: [52, 118, 75]
}

const num = (value, decimals = 2) =>
  value === null || value === undefined || !Number.isFinite(Number(value))
    ? '-'
    : Number(value).toLocaleString('id-ID', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      })

function safeFileName(properties) {
  const nop = getAttr(properties, 'nop')
  return String(nop || 'persil').replace(/[^a-zA-Z0-9_-]/g, '_')
}

function todayLabel() {
  return new Date().toLocaleString('id-ID', {
    dateStyle: 'long',
    timeStyle: 'short'
  })
}

// ------------------------------------------
// Baris metrik per modul (dipakai PDF dan CSV)
// ------------------------------------------

export function buildMetricRows({
  feature,
  geometryResult,
  accessibilityResult,
  landuseResult,
  facilityResult
}) {
  const rows = []
  const attributeArea = parseAreaValue(
    getAttr(feature?.properties, 'luas_tanah')
  )

  if (geometryResult) {
    rows.push(['Geometri', 'Luas geometri', `${num(geometryResult.area)} m2`])
    rows.push([
      'Geometri',
      'Luas pada atribut',
      attributeArea === null ? '-' : `${num(attributeArea)} m2`
    ])
    rows.push([
      'Geometri',
      'Keliling',
      `${num(geometryResult.perimeterMeters)} m`
    ])
    rows.push([
      'Geometri',
      'Titik pusat (lat, lon)',
      `${num(geometryResult.centroid?.latitude, 6)}, ${num(geometryResult.centroid?.longitude, 6)}`
    ])
  }

  if (accessibilityResult) {
    rows.push([
      'Aksesibilitas',
      'Jarak ke jalan terdekat',
      `${num(accessibilityResult.distanceMeters)} m`
    ])
    rows.push([
      'Aksesibilitas',
      'Nama / fungsi jalan',
      `${accessibilityResult.roadName} / ${accessibilityResult.roadFunction}`
    ])
  }

  if (landuseResult) {
    ;(landuseResult.results || []).forEach(item => {
      rows.push([
        'Penggunaan Lahan',
        item.category,
        `${num(item.percentage, 1)}% (${num(item.area)} m2)`
      ])
    })

    if (landuseResult.parcelArea > 0) {
      rows.push([
        'Penggunaan Lahan',
        'Tidak tercakup data',
        `${num((landuseResult.uncoveredArea / landuseResult.parcelArea) * 100, 1)}%`
      ])
    }
  }

  if (facilityResult) {
    const nearest = facilityResult.nearestFacility

    if (nearest) {
      rows.push([
        'Fasilitas',
        'Objek terdekat',
        `${nearest.name} (${nearest.mainType}) - ${num(nearest.distanceMeters, 0)} m`
      ])
    }

    rows.push([
      'Fasilitas',
      'Jumlah objek dalam 500 m',
      String(
        (facilityResult.results || []).filter(
          item => item.distanceMeters <= 500
        ).length
      )
    ])
  }

  return rows
}

// ------------------------------------------
// CSV temuan
// ------------------------------------------

function csvCell(value) {
  const text = String(value ?? '')
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function downloadFindingsCSV({ feature, findings }) {
  const header = [
    'NOP',
    'Tingkat',
    'Modul',
    'Temuan',
    'Data',
    'Saran tindak lanjut'
  ]

  const nop = getAttr(feature?.properties, 'nop') || ''

  const lines = [
    header.map(csvCell).join(','),
    ...findings.map(item =>
      [
        nop,
        item.severityLabel,
        item.moduleLabel,
        item.title,
        item.detail,
        item.advice
      ]
        .map(csvCell)
        .join(',')
    )
  ]

  // BOM agar Excel membaca UTF-8 dengan benar
  const blob = new Blob(['﻿' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;'
  })

  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `Temuan_Persil_${safeFileName(feature?.properties)}.csv`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

// ------------------------------------------
// PDF laporan
// ------------------------------------------

export async function downloadFindingsPDF({
  feature,
  geometryResult,
  accessibilityResult,
  landuseResult,
  facilityResult,
  findings,
  counts,
  basemap = 'osm'
}) {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' })

  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const margin = 15
  const contentWidth = pageWidth - margin * 2
  const bottom = pageHeight - 18

  let y = margin

  const ensureSpace = needed => {
    if (y + needed > bottom) {
      pdf.addPage()
      y = margin
    }
  }

  const heading = text => {
    ensureSpace(14)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(11)
    pdf.setTextColor(23, 79, 61)
    pdf.text(text, margin, y)
    pdf.setDrawColor(190, 205, 195)
    pdf.line(margin, y + 1.8, pageWidth - margin, y + 1.8)
    pdf.setTextColor(0, 0, 0)
    y += 8
  }

  const paragraph = (text, { size = 9, style = 'normal', color } = {}) => {
    pdf.setFont('helvetica', style)
    pdf.setFontSize(size)
    if (color) pdf.setTextColor(...color)

    const lines = pdf.splitTextToSize(String(text), contentWidth)
    const lineHeight = size * 0.45

    lines.forEach(line => {
      ensureSpace(lineHeight + 1)
      pdf.text(line, margin, y)
      y += lineHeight
    })

    pdf.setTextColor(0, 0, 0)
    y += 1.5
  }

  // ----- Judul
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(16)
  pdf.setTextColor(23, 79, 61)
  pdf.text('LAPORAN ANALISIS SPASIAL PERSIL', margin, y)
  y += 6

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9)
  pdf.setTextColor(110, 110, 110)
  pdf.text(`LANDWISE - dibuat ${todayLabel()}`, margin, y)
  pdf.setTextColor(0, 0, 0)
  y += 6

  // Kotak catatan indikasi awal
  pdf.setFillColor(253, 246, 236)
  pdf.setDrawColor(224, 190, 140)
  const noteLines = pdf.splitTextToSize(DISCLAIMER, contentWidth - 6)
  const noteHeight = noteLines.length * 3.6 + 5
  pdf.rect(margin, y, contentWidth, noteHeight, 'FD')
  pdf.setFont('helvetica', 'italic')
  pdf.setFontSize(8)
  pdf.setTextColor(120, 80, 30)
  pdf.text(noteLines, margin + 3, y + 5)
  pdf.setTextColor(0, 0, 0)
  y += noteHeight + 6

  // ----- Identitas persil
  heading('1. Identitas Persil')

  const identity = [
    ['NOP', getAttr(feature?.properties, 'nop')],
    ['Letak objek', getAttr(feature?.properties, 'letak_objek', 'letak_obje')],
    ['Status hak', getAttr(feature?.properties, 'status_hak')],
    ['Penggunaan tanah', getAttr(feature?.properties, 'peng_tanah')]
  ].filter(([, value]) => value !== undefined)

  identity.forEach(([label, value]) => {
    ensureSpace(6)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.text(label, margin, y)
    pdf.setFont('helvetica', 'normal')
    const lines = pdf.splitTextToSize(
      String(value),
      contentWidth * 0.64
    )
    pdf.text(lines, margin + contentWidth * 0.32, y)
    y += Math.max(5, lines.length * 4)
  })
  y += 2

  // ----- Peta
  let mapResult = null
  try {
    mapResult = await renderParcelMapImage(feature?.geometry, basemap)
  } catch (error) {
    console.error('Render peta laporan:', error)
  }

  if (mapResult) {
    const imageHeight = contentWidth * mapResult.ratio
    ensureSpace(imageHeight + 8)

    pdf.addImage(
      mapResult.dataUrl,
      'JPEG',
      margin,
      y,
      contentWidth,
      imageHeight
    )
    pdf.setDrawColor(200, 200, 200)
    pdf.rect(margin, y, contentWidth, imageHeight)
    y += imageHeight + 4

    paragraph(
      mapResult.hasBasemap
        ? 'Peta persil (garis oranye = bidang yang dianalisis).'
        : 'Peta persil tanpa basemap (tile peta tidak dapat dimuat).',
      { size: 8, style: 'italic', color: [110, 110, 110] }
    )
  } else {
    paragraph('Peta persil tidak dapat dibuat untuk laporan ini.', {
      size: 8,
      style: 'italic',
      color: [150, 90, 40]
    })
  }

  y += 2

  // ----- Ringkasan temuan
  heading('2. Ringkasan Temuan')
  paragraph(
    `${findings.length} temuan: ${counts.penting} Penting, ${counts.perhatian} Perhatian, ${counts.informasi} Informasi.`
  )

  // ----- Temuan dan saran
  heading('3. Temuan dan Saran Tindak Lanjut')

  if (!findings.length) {
    paragraph(
      'Tidak ada temuan yang melampaui ambang batas pada analisis ini.'
    )
  }

  findings.forEach((item, index) => {
    const detailLines = pdf.splitTextToSize(
      item.detail,
      contentWidth - 6
    )
    const adviceLines = pdf.splitTextToSize(
      `Saran: ${item.advice}`,
      contentWidth - 6
    )

    const blockHeight =
      8 + detailLines.length * 3.9 + adviceLines.length * 3.9 + 4

    ensureSpace(Math.min(blockHeight, 40))

    const color = SEVERITY_COLOR[item.severity]

    pdf.setFillColor(...color)
    pdf.rect(margin, y - 3.5, 1.6, 4.5, 'F')

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9.5)
    pdf.setTextColor(...color)
    pdf.text(`${index + 1}. ${item.severityLabel.toUpperCase()}`, margin + 4, y)

    pdf.setTextColor(0, 0, 0)
    const titleX = margin + 4 + pdf.getTextWidth(`${index + 1}. ${item.severityLabel.toUpperCase()}  `)
    const titleLines = pdf.splitTextToSize(
      `${item.title} [${item.moduleLabel}]`,
      contentWidth - (titleX - margin)
    )
    pdf.text(titleLines, titleX, y)
    y += Math.max(1, titleLines.length) * 4.4

    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)

    detailLines.forEach(line => {
      ensureSpace(4)
      pdf.text(line, margin + 4, y)
      y += 3.9
    })

    pdf.setFont('helvetica', 'italic')
    pdf.setTextColor(60, 90, 70)

    adviceLines.forEach(line => {
      ensureSpace(4)
      pdf.text(line, margin + 4, y)
      y += 3.9
    })

    pdf.setTextColor(0, 0, 0)
    y += 3.5
  })

  // ----- Tabel metrik
  heading('4. Metrik Analisis')

  const rows = buildMetricRows({
    feature,
    geometryResult,
    accessibilityResult,
    landuseResult,
    facilityResult
  })

  const colModule = margin
  const colMetric = margin + contentWidth * 0.2
  const colValue = margin + contentWidth * 0.55

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(8.5)
  pdf.setFillColor(238, 244, 239)
  ensureSpace(8)
  pdf.rect(margin, y - 4, contentWidth, 6, 'F')
  pdf.text('Modul', colModule + 1, y)
  pdf.text('Parameter', colMetric, y)
  pdf.text('Nilai', colValue, y)
  y += 5

  pdf.setFont('helvetica', 'normal')
  rows.forEach(([module, metric, value]) => {
    const metricLines = pdf.splitTextToSize(metric, contentWidth * 0.33)
    const valueLines = pdf.splitTextToSize(value, contentWidth * 0.43)
    const lines = Math.max(metricLines.length, valueLines.length)

    ensureSpace(lines * 4 + 2)

    pdf.text(module, colModule + 1, y)
    pdf.text(metricLines, colMetric, y)
    pdf.text(valueLines, colValue, y)

    y += lines * 4 + 1
    pdf.setDrawColor(230, 230, 230)
    pdf.line(margin, y - 2.5, pageWidth - margin, y - 2.5)
  })

  // ----- Nomor halaman
  const pageCount = pdf.getNumberOfPages()

  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(8)
    pdf.setTextColor(130, 130, 130)
    pdf.text(
      'LANDWISE - indikasi awal berbasis data spasial, perlu verifikasi',
      margin,
      pageHeight - 8
    )
    pdf.text(
      `Halaman ${page} / ${pageCount}`,
      pageWidth - margin,
      pageHeight - 8,
      { align: 'right' }
    )
  }

  pdf.save(`Laporan_Analisis_Spasial_${safeFileName(feature?.properties)}.pdf`)
}
