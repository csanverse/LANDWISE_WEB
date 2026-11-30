// ==========================================
// MESIN TEMUAN & REKOMENDASI (BERBASIS ATURAN)
// ------------------------------------------
// File baru. Tidak bergantung pada React/Leaflet/Turf, hanya membaca
// hasil analisis yang SUDAH dihitung oleh AnalisisSpasial.jsx.
// Semua ambang batas ada di DEFAULT_THRESHOLDS supaya mudah diubah
// setelah divalidasi dengan perangkat desa / petugas pertanahan.
// ==========================================

export const SEVERITY = {
  penting: { id: 'penting', label: 'Penting', rank: 3 },
  perhatian: { id: 'perhatian', label: 'Perhatian', rank: 2 },
  informasi: { id: 'informasi', label: 'Informasi', rank: 1 }
}

// Angka di bawah ini adalah titik awal (belum divalidasi lapangan).
export const DEFAULT_THRESHOLDS = {
  geometry: {
    // Indeks kekompakan Polsby-Popper = 4*pi*A / P^2 (1 = lingkaran,
    // persegi = 0,785, persegi panjang 1:4 = 0,502, 1:8 = 0,279).
    compactnessAttention: 0.3,
    compactnessImportant: 0.15,
    smallAreaM2: 30,
    areaDiffAttentionPct: 10,
    areaDiffImportantPct: 25
  },
  accessibility: {
    distanceAttentionM: 50,
    distanceImportantM: 150
  },
  landuse: {
    roadOverlapAttentionPct: 5,
    roadOverlapImportantPct: 25,
    paddyDominantPct: 50,
    mixedCategoryMinPct: 10,
    mixedCategoryCount: 3,
    uncoveredAttentionPct: 10,
    dataOverlapPct: 105
  },
  facilities: {
    nearestFarM: 1000,
    radiusM: 500,
    minCountInRadius: 3
  }
}

// ------------------------------------------
// Helper
// ------------------------------------------

const fmt = (value, decimals = 0) =>
  Number(value).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })

// Cari atribut tanpa peduli huruf besar/kecil: getAttr(props, 'luas_tanah')
export function getAttr(properties, ...names) {
  if (!properties) return undefined

  const lowerMap = {}
  Object.keys(properties).forEach(key => {
    lowerMap[key.toLowerCase()] = properties[key]
  })

  for (const name of names) {
    const value = lowerMap[String(name).toLowerCase()]
    if (value !== null && value !== undefined && value !== '') return value
  }

  return undefined
}

// Mengubah teks luas ("1.250", "1.250,5", "125.5", 340) menjadi angka m².
// Titik dianggap pemisah ribuan hanya jika polanya 1.234 / 12.345.678
// (sama seperti perlakuan pada backend /dashboard/statistics).
export function parseAreaValue(raw) {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null

  const cleaned = String(raw).replace(/[^0-9,.-]/g, '')
  if (!cleaned) return null

  let normalized = cleaned

  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.')
  } else if (cleaned.includes(',') && !cleaned.includes('.')) {
    normalized = cleaned.replace(',', '.')
  } else if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.')
  }

  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

function makeFinding({
  id,
  module,
  severity,
  title,
  detail,
  advice
}) {
  return {
    id,
    module,
    severity,
    severityLabel: SEVERITY[severity].label,
    title,
    detail,
    advice
  }
}

const MODULE_LABEL = {
  geometri: 'Geometri',
  aksesibilitas: 'Aksesibilitas',
  penggunaan: 'Penggunaan Lahan',
  fasilitas: 'Fasilitas'
}

// ------------------------------------------
// Aturan per modul
// ------------------------------------------

function geometryFindings({ feature, geometryResult }, t) {
  const out = []

  if (!geometryResult) {
    out.push(
      makeFinding({
        id: 'geo-tidak-ada',
        module: 'geometri',
        severity: 'informasi',
        title: 'Geometri persil belum dapat dianalisis',
        detail: 'Hasil analisis geometri tidak tersedia.',
        advice:
          'Pilih ulang persil atau periksa kelengkapan geometri pada GeoServer.'
      })
    )
    return out
  }

  const area = geometryResult.area
  const perimeter = geometryResult.perimeterMeters

  // Bentuk memanjang / tidak beraturan
  if (area > 0 && perimeter > 0) {
    const compactness = (4 * Math.PI * area) / perimeter ** 2

    if (compactness < t.compactnessAttention) {
      const important = compactness < t.compactnessImportant

      out.push(
        makeFinding({
          id: 'geo-bentuk',
          module: 'geometri',
          severity: important ? 'penting' : 'perhatian',
          title: 'Bentuk bidang sangat memanjang atau tidak beraturan',
          detail: `Indeks kekompakan ${fmt(compactness, 2)} (persegi = 0,79; semakin kecil semakin memanjang/berliku). Luas ${fmt(area)} m², keliling ${fmt(perimeter)} m.`,
          advice:
            'Periksa ulang batas bidang atau hasil digitasi, lalu cocokkan dengan dokumen (sertipikat/gambar ukur). Bentuk seperti ini juga dapat membatasi pemanfaatan lahan.'
        })
      )
    }
  }

  // Luas sangat kecil
  if (area > 0 && area < t.smallAreaM2) {
    out.push(
      makeFinding({
        id: 'geo-kecil',
        module: 'geometri',
        severity: 'perhatian',
        title: 'Luas bidang sangat kecil',
        detail: `Luas geometri hanya ${fmt(area)} m².`,
        advice:
          'Periksa apakah bidang ini sisa pemisahan, bagian ruang jalan, atau kesalahan digitasi.'
      })
    )
  }

  // Selisih luas geometri vs atribut luas_tanah
  const rawArea = getAttr(
    feature?.properties,
    'luas_tanah',
    'luas_tanah_m2'
  )
  const attributeArea = parseAreaValue(rawArea)

  if (attributeArea === null) {
    out.push(
      makeFinding({
        id: 'geo-luas-atribut-kosong',
        module: 'geometri',
        severity: 'informasi',
        title: 'Luas pada atribut tidak tersedia',
        detail:
          'Atribut luas tanah kosong atau tidak terbaca, sehingga tidak dapat dibandingkan dengan luas hitungan geometri.',
        advice:
          'Lengkapi atribut luas tanah dari dokumen agar data dapat diverifikasi.'
      })
    )
  } else if (attributeArea > 0 && area > 0) {
    const diff = area - attributeArea
    const diffPct = (diff / attributeArea) * 100
    const absPct = Math.abs(diffPct)

    if (absPct > t.areaDiffAttentionPct) {
      const direction = diff > 0 ? 'lebih besar' : 'lebih kecil'

      out.push(
        makeFinding({
          id: 'geo-selisih-luas',
          module: 'geometri',
          severity:
            absPct > t.areaDiffImportantPct ? 'penting' : 'perhatian',
          title: 'Luas geometri berbeda dengan luas pada atribut',
          detail: `Luas geometri ${fmt(area)} m² ${direction} ${fmt(absPct, 1)}% dari luas atribut ${fmt(attributeArea)} m² (selisih ${fmt(Math.abs(diff))} m²).`,
          advice:
            'Cocokkan dengan dokumen (sertipikat/gambar ukur). Selisih besar dapat berarti batas bidang perlu diperbaiki, atribut luas salah catat, atau ada bidang yang belum dipisah/digabung.'
        })
      )
    }
  }

  return out
}

function accessibilityFindings({ accessibilityResult }, t) {
  const out = []

  if (!accessibilityResult) {
    out.push(
      makeFinding({
        id: 'akses-tidak-ada',
        module: 'aksesibilitas',
        severity: 'informasi',
        title: 'Aksesibilitas belum dapat dievaluasi',
        detail:
          'Data jaringan jalan belum termuat atau tidak ada ruas valid.',
        advice: 'Tunggu data jalan termuat, lalu pilih ulang persil.'
      })
    )
    return out
  }

  const distance = accessibilityResult.distanceMeters
  const roadName = accessibilityResult.roadName || 'tidak bernama'
  const roadFunction = accessibilityResult.roadFunction || '-'

  if (distance > t.distanceAttentionM) {
    out.push(
      makeFinding({
        id: 'akses-jarak',
        module: 'aksesibilitas',
        severity:
          distance > t.distanceImportantM ? 'penting' : 'perhatian',
        title: 'Akses jalan terbatas',
        detail: `Jarak garis lurus dari titik pusat persil ke jalan terdekat ${fmt(distance)} m (${roadName}, ${roadFunction}).`,
        advice:
          'Periksa kemungkinan akses lewat bidang lain atau jalan setapak, dan pertimbangkan hal ini sebelum pemanfaatan yang membutuhkan akses kendaraan.'
      })
    )
  }

  if (/lingkungan/i.test(roadFunction)) {
    out.push(
      makeFinding({
        id: 'akses-kelas-rendah',
        module: 'aksesibilitas',
        severity: 'informasi',
        title: 'Jalan terdekat berkelas rendah',
        detail: `Jalan terdekat berfungsi sebagai ${roadFunction} (${roadName}).`,
        advice:
          'Cek lebar dan kondisi jalan jika persil akan dipakai untuk kegiatan yang membutuhkan kendaraan besar.'
      })
    )
  }

  return out
}

function landuseFindings({ landuseResult }, t) {
  const out = []

  if (!landuseResult) {
    out.push(
      makeFinding({
        id: 'lahan-tidak-ada',
        module: 'penggunaan',
        severity: 'informasi',
        title: 'Penggunaan lahan belum dapat dievaluasi',
        detail:
          'Data penggunaan lahan belum termuat atau tidak beririsan dengan persil.',
        advice: 'Tunggu data termuat, lalu pilih ulang persil.'
      })
    )
    return out
  }

  const results = landuseResult.results || []
  const pct = category =>
    results.find(item => item.category === category)?.percentage || 0

  // Irisan dengan ruang jalan
  const roadPct = pct('Jalan')

  if (roadPct >= t.roadOverlapAttentionPct) {
    out.push(
      makeFinding({
        id: 'lahan-jalan',
        module: 'penggunaan',
        severity:
          roadPct >= t.roadOverlapImportantPct ? 'penting' : 'perhatian',
        title: 'Persil beririsan dengan ruang jalan',
        detail: `${fmt(roadPct, 1)}% luas persil (${fmt(results.find(i => i.category === 'Jalan')?.area || 0)} m²) berada pada poligon penggunaan lahan Jalan.`,
        advice:
          'Verifikasi batas bidang dengan ruang jalan di lapangan. Bagian yang masuk ruang jalan dapat menjadi sumber sengketa atau keterbatasan pemanfaatan.'
      })
    )
  }

  // Sawah dominan
  const paddyPct = pct('Sawah')

  if (paddyPct > t.paddyDominantPct) {
    out.push(
      makeFinding({
        id: 'lahan-sawah',
        module: 'penggunaan',
        severity: 'perhatian',
        title: 'Persil didominasi sawah',
        detail: `${fmt(paddyPct, 1)}% luas persil berada pada penggunaan lahan Sawah.`,
        advice:
          'Perhatikan aturan perlindungan lahan pertanian. Perubahan fungsi lahan perlu diverifikasi ke dinas/instansi terkait; data ini belum memuat RTRW/RDTR.'
      })
    )
  }

  // Penggunaan campuran
  const significant = results.filter(
    item => item.percentage >= t.mixedCategoryMinPct
  )

  if (significant.length >= t.mixedCategoryCount) {
    out.push(
      makeFinding({
        id: 'lahan-campuran',
        module: 'penggunaan',
        severity: 'informasi',
        title: 'Persil mencakup banyak jenis penggunaan lahan',
        detail: `${significant.length} kategori masing-masing minimal ${t.mixedCategoryMinPct}%: ${significant
          .map(item => `${item.category} (${fmt(item.percentage, 1)}%)`)
          .join(', ')}.`,
        advice:
          'Periksa apakah bidang ini perlu dipecah, atau apakah batas poligon penggunaan lahan perlu disesuaikan.'
      })
    )
  }

  // Bagian persil yang tidak tercakup data
  const uncoveredPct =
    landuseResult.parcelArea > 0
      ? (landuseResult.uncoveredArea / landuseResult.parcelArea) * 100
      : 0

  if (uncoveredPct > t.uncoveredAttentionPct) {
    out.push(
      makeFinding({
        id: 'lahan-tak-tercakup',
        module: 'penggunaan',
        severity: 'informasi',
        title: 'Sebagian persil tidak tercakup data penggunaan lahan',
        detail: `${fmt(uncoveredPct, 1)}% luas persil (${fmt(landuseResult.uncoveredArea)} m²) tidak beririsan dengan poligon penggunaan lahan mana pun.`,
        advice:
          'Lengkapi data penggunaan lahan pada bagian tersebut atau periksa kesesuaian batas antar data.'
      })
    )
  }

  // Kualitas data: poligon penggunaan lahan saling tumpang tindih
  if (landuseResult.totalPercentage > t.dataOverlapPct) {
    out.push(
      makeFinding({
        id: 'lahan-tumpang-data',
        module: 'penggunaan',
        severity: 'perhatian',
        title: 'Poligon penggunaan lahan saling tumpang tindih',
        detail: `Total persentase irisan ${fmt(landuseResult.totalPercentage, 1)}% (lebih dari 100%), sehingga ada poligon penggunaan lahan yang bertumpukan pada persil ini.`,
        advice:
          'Perbaiki data penggunaan lahan agar persentase per kategori dapat dipercaya.'
      })
    )
  }

  return out
}

function facilityFindings({ facilityResult }, t) {
  const out = []

  if (!facilityResult) {
    out.push(
      makeFinding({
        id: 'fasilitas-tidak-ada',
        module: 'fasilitas',
        severity: 'informasi',
        title: 'Kedekatan fasilitas belum dapat dievaluasi',
        detail: 'Data toponimi belum termuat atau tidak ada titik valid.',
        advice: 'Tunggu data termuat, lalu pilih ulang persil.'
      })
    )
    return out
  }

  const nearest = facilityResult.nearestFacility
  const countInRadius = (facilityResult.results || []).filter(
    item => item.distanceMeters <= t.radiusM
  ).length

  if (nearest && nearest.distanceMeters > t.nearestFarM) {
    out.push(
      makeFinding({
        id: 'fasilitas-jauh',
        module: 'fasilitas',
        severity: 'perhatian',
        title: 'Objek toponimi terdekat cukup jauh',
        detail: `Objek terdekat "${nearest.name}" (${nearest.mainType}) berjarak ${fmt(nearest.distanceMeters)} m.`,
        advice:
          'Pertimbangkan keterbatasan layanan sekitar dalam perencanaan pemanfaatan persil.'
      })
    )
  } else if (countInRadius < t.minCountInRadius) {
    out.push(
      makeFinding({
        id: 'fasilitas-sedikit',
        module: 'fasilitas',
        severity: countInRadius === 0 ? 'perhatian' : 'informasi',
        title: `Sedikit objek toponimi dalam radius ${t.radiusM} m`,
        detail: `Hanya ${countInRadius} objek dalam radius ${t.radiusM} m dari titik pusat persil.`,
        advice:
          'Pertimbangkan keterbatasan layanan sekitar dalam perencanaan pemanfaatan persil. Data toponimi tidak seluruhnya fasilitas umum.'
      })
    )
  }

  return out
}

// ------------------------------------------
// Fungsi utama
// ------------------------------------------

/**
 * @param {object} input { feature, geometryResult, accessibilityResult,
 *                         landuseResult, facilityResult }
 * @param {object} [overrides] timpa sebagian ambang batas, mis.
 *                             { accessibility: { distanceAttentionM: 75 } }
 * @returns {{ findings: Array, counts: object, hasImportant: boolean }}
 */
export function generateFindings(input, overrides = {}) {
  const t = {
    geometry: { ...DEFAULT_THRESHOLDS.geometry, ...overrides.geometry },
    accessibility: {
      ...DEFAULT_THRESHOLDS.accessibility,
      ...overrides.accessibility
    },
    landuse: { ...DEFAULT_THRESHOLDS.landuse, ...overrides.landuse },
    facilities: {
      ...DEFAULT_THRESHOLDS.facilities,
      ...overrides.facilities
    }
  }

  const findings = [
    ...geometryFindings(input, t.geometry),
    ...accessibilityFindings(input, t.accessibility),
    ...landuseFindings(input, t.landuse),
    ...facilityFindings(input, t.facilities)
  ].map(item => ({ ...item, moduleLabel: MODULE_LABEL[item.module] }))

  // Urutkan: Penting -> Perhatian -> Informasi (stabil terhadap urutan modul)
  findings.sort(
    (a, b) => SEVERITY[b.severity].rank - SEVERITY[a.severity].rank
  )

  const counts = { penting: 0, perhatian: 0, informasi: 0 }
  findings.forEach(item => {
    counts[item.severity] += 1
  })

  return {
    findings,
    counts,
    hasImportant: counts.penting > 0
  }
}
