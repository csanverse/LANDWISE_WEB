import { useState, useEffect, useRef, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { auth } from '../firebase'
import L from 'leaflet'

import {
  MapContainer,
  TileLayer,
  ZoomControl,
  Circle,
  CircleMarker,
  Popup,
  GeoJSON,
  useMap,
  useMapEvents
} from 'react-leaflet'

import '@geoman-io/leaflet-geoman-free'
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css'

import shp from 'shpjs'
import { kml as kmlToGeoJSON } from '@tmcw/togeojson'
import JSZip from 'jszip'
import { jsPDF } from 'jspdf'
import * as turf from '@turf/turf'

import 'leaflet/dist/leaflet.css'
import './PetaPersil.css'


/* =================================
   KONFIGURASI LANDWISE API
================================= */
const API_URL = (import.meta.env.VITE_API_URL || 'https://landwise-api.vercel.app').replace(/\/$/, '')
const MAP_ENDPOINTS = {
  jalan: `${API_URL}/map/jaringan-jalan`,
  penggunaan: `${API_URL}/map/penggunaan-lahan`,
  toponim: `${API_URL}/map/toponimi`
}
async function readGeoJSONResponse(response, label) {
  if (!response.ok) throw new Error(`${label}: HTTP ${response.status}`)
  if (!(response.headers.get('content-type') || '').includes('application/json')) {
    throw new Error(`${label}: respons API bukan JSON.`)
  }
  const data = await response.json()
  if (data?.type === 'Feature') return { type: 'FeatureCollection', features: [data] }
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error(`${label}: format GeoJSON tidak valid.`)
  }
  return data
}

/*
  Atribut persil yang boleh dilihat Guest.
  Status_Hak dibuka karena dipakai untuk klasifikasi warna peta
  dan informasi umum pada popup. NOP, identitas pemilik, alamat,
  serta informasi pajak tetap hanya tersedia untuk akun berwenang.
*/
const GUEST_PARCEL_FIELDS = [
  'letak_objek',
  'letak_obje',
  'luas_tanah',
  'penggunaan_tanah',
  'peng_tanah',
  'penggunaan_bangunan',
  'peng_bangu',
  'status_hak'
]

const isGuestVisibleField = key =>
  GUEST_PARCEL_FIELDS.includes(String(key).toLowerCase())

// Warna klasifikasi status hak persil.
const STATUS_HAK_COLORS = {
  'HAK MILIK': '#198754',
  'HAK PAKAI': '#E5A323',
  'HAK PENGELOLAAN': '#3478C8',
  'BELUM TERIDENTIFIKASI': '#999999'
}

const normalizeStatusHak = value =>
  String(value ?? '').trim().toUpperCase()

const getStatusHakColor = value =>
  STATUS_HAK_COLORS[normalizeStatusHak(value)] ||
  STATUS_HAK_COLORS['BELUM TERIDENTIFIKASI']

const STATUS_HAK_LEGEND = [
  { label: 'Hak Milik', color: STATUS_HAK_COLORS['HAK MILIK'] },
  { label: 'Hak Pakai', color: STATUS_HAK_COLORS['HAK PAKAI'] },
  { label: 'Hak Pengelolaan', color: STATUS_HAK_COLORS['HAK PENGELOLAAN'] },
  { label: 'Belum Teridentifikasi / Lainnya', color: STATUS_HAK_COLORS['BELUM TERIDENTIFIKASI'] }
]

const getParcelPropertyLabel = key => {
  const labels = {
    status_hak: 'Status Hak',
    luas_tanah: 'Luas Tanah',
    letak_objek: 'Letak Objek',
    penggunaan_tanah: 'Penggunaan Tanah',
    penggunaan_bangunan: 'Penggunaan Bangunan'
  }

  return labels[String(key).toLowerCase()] ||
    String(key).replaceAll('_', ' ')
}

const INITIAL_CENTER = [-7.618974, 110.189347]
const INITIAL_ZOOM = 15
const MIN_ZOOM = 4
const MAX_ZOOM = 18


/* =================================
   DATA LAYER LANDWISE
================================= */

const initialLayers = [
  { id: 'persil', name: 'Persil Tanah', group: 'Pertanahan', type: 'Polygon', color: '#198754', source: 'FastAPI / PostGIS', year: 'Belum ditentukan', crs: 'EPSG:4326', available: true, visible: true, opacity: 100 },
  { id: 'penggunaan', name: 'Penggunaan Lahan', group: 'Penggunaan Tanah', type: 'Polygon', color: '#e2a84b', source: 'LANDWISE API / PostGIS', year: 'Belum ditentukan', crs: 'EPSG:4326', available: true, visible: false, opacity: 75 },
  { id: 'jalan', name: 'Jaringan Jalan', group: 'Aksesibilitas', type: 'MultiLineString', color: '#d65b4a', source: 'LANDWISE API / PostGIS', year: 'Belum ditentukan', crs: 'EPSG:4326', available: true, visible: false, opacity: 100 },
  { id: 'toponim', name: 'Toponimi', group: 'Toponimi', type: 'Point', color: '#3e91b5', source: 'LANDWISE API / PostGIS', year: 'Belum ditentukan', crs: 'EPSG:4326', available: true, visible: false, opacity: 100 }
]

const getLayerGroups = layers => [
  ...new Set(layers.map(layer => layer.group))
]


/* =================================
   UTILITAS
================================= */

function formatArea(area) {
  return area >= 10000
    ? `${(area / 10000).toFixed(3)} ha`
    : `${area.toFixed(2)} m²`
}

function getFeatureCollection(data) {
  if (data?.type === 'FeatureCollection') return data

  if (data?.type === 'Feature') {
    return {
      type: 'FeatureCollection',
      features: [data]
    }
  }

  throw new Error('Data tidak memiliki struktur GeoJSON yang valid.')
}

function analyzeParcelGeometry(feature) {
  if (!feature?.geometry) return null

  try {
    const area = turf.area(feature)

    const boundary = turf.polygonToLine(feature)
    const perimeter = turf.length(boundary, {
      units: 'kilometers'
    })

    const center = turf.centroid(feature)

    return {
      area,
      perimeter,
      geometry: feature.geometry,
      centroid: {
        longitude: center.geometry.coordinates[0],
        latitude: center.geometry.coordinates[1]
      }
    }
  } catch (error) {
    console.error('Analisis geometri persil:', error)
    return null
  }
}


/* =================================
   POPUP & KLASIFIKASI LAYER SPASIAL
   (Penggunaan Lahan, Jaringan Jalan, Toponimi)
================================= */

const normalizeKey = key =>
  String(key ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')


/* =================================
   QUERY FILTER PERSIL
================================= */
const getParcelAttribute = (properties = {}, aliases = []) => {
  const entries = Object.entries(properties || {})
  for (const alias of aliases) {
    const match = entries.find(([key, value]) =>
      normalizeKey(key) === normalizeKey(alias) &&
      value !== null && value !== undefined && String(value).trim() !== ''
    )
    if (match) return match[1]
  }
  return ''
}

const parseAreaValue = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  let text = String(value ?? '').trim().replace(/[^0-9.,-]/g, '')
  if (!text) return null
  if (text.includes('.') && text.includes(',')) {
    text = text.replace(/\./g, '').replace(',', '.')
  } else if (text.includes(',')) {
    text = text.replace(',', '.')
  }
  const number = Number(text)
  return Number.isFinite(number) ? number : null
}

const getParcelArea = properties => parseAreaValue(
  getParcelAttribute(properties, ['luas_tanah', 'luas_tan', 'luas', 'area'])
)

const getParcelStatusHak = properties => String(
  getParcelAttribute(properties, ['status_hak', 'status_sub', 'status_hak_tanah'])
).trim()

const getParcelLandUse = properties => String(
  getParcelAttribute(properties, ['penggunaan_tanah', 'peng_tanah', 'penggunaan_lahan', 'penggunaan'])
).trim()

const getUniqueParcelValues = (collection, getter) => [...new Set(
  (collection?.features || []).map(feature => getter(feature.properties || '')).filter(Boolean)
)].sort((a, b) => String(a).localeCompare(String(b), 'id'))

const parcelMatchesQuery = (properties, query) => {
  if (!query?.active) return true
  const area = getParcelArea(properties)
  if (query.minArea !== '' && (area === null || area < Number(query.minArea))) return false
  if (query.maxArea !== '' && (area === null || area > Number(query.maxArea))) return false
  if (query.statusHak && getParcelStatusHak(properties).toLowerCase() !== query.statusHak.toLowerCase()) return false
  if (query.landUse && getParcelLandUse(properties).toLowerCase() !== query.landUse.toLowerCase()) return false
  return true
}

const isEmptyValue = value =>
  value === null || value === undefined || String(value).trim() === ''

// Mencari atribut berdasarkan nama kolom persis, lalu berdasarkan pola nama kolom
// (berguna jika nama kolom shapefile terpotong, mis. "kegiatan_o").
// Hanya atribut yang berisi nilai yang dikembalikan: [namaKolom, nilai].
function findProperty(properties, candidates, patterns = []) {
  const entries = Object.entries(properties || {}).filter(
    ([, value]) => !isEmptyValue(value)
  )

  for (const candidate of candidates) {
    const found = entries.find(([key]) => normalizeKey(key) === candidate)
    if (found) return found
  }

  for (const pattern of patterns) {
    const found = entries.find(([key]) => pattern.test(normalizeKey(key)))
    if (found) return found
  }

  return null
}

/*
  Daftar kemungkinan nama kolom di tabel PostGIS / shapefile.
  Tulis huruf kecil tanpa spasi atau underscore.
  Jika nama kolom di API kamu berbeda, tambahkan di sini.
*/

// Penggunaan lahan: kolom klasifikasi warna = kegiatan_o
const KEGIATAN_KEYS = ['kegiatano', 'kegiatan', 'kegiatanobjek', 'kegiatanobj']
const KEGIATAN_PATTERNS = [/^kegiatan/]

// Cadangan jika kolom kegiatan tidak ada
const KETERANGAN_KEYS = ['keterangan', 'ket', 'remark', 'remarks']
const KETERANGAN_PATTERNS = [/^keteran/]

const NAMA_JALAN_KEYS = [
  'namajalan',
  'namajln',
  'namaruasjalan',
  'namaruas',
  'nmjalan',
  'nama',
  'namobj',
  'name'
]
const NAMA_JALAN_PATTERNS = [/nama/, /^nm/, /name/]

const FUNGSI_JALAN_KEYS = [
  'fungsijalan',
  'fungsijln',
  'fungsijal',
  'fungsi',
  'fgsjln',
  'klasifikasijalan'
]
const FUNGSI_JALAN_PATTERNS = [/fungsi/, /^fgs/, /^fung/]

// Toponimi: kolom klasifikasi warna = jenis
const TOPONIM_CLASS_KEYS = ['jenis', 'jenistoponim']
const TOPONIM_CLASS_PATTERNS = [/^jenis/]

/*
  Popup Penggunaan Lahan menampilkan SEMUA atribut (kecuali id).
  Jika ingin dibatasi, isi dengan daftar kolom, mis. ['keterangan'].
  (huruf kecil, tanpa spasi/underscore). null = tampilkan semua.
*/
const PENGGUNAAN_POPUP_FIELDS = null

// Toleransi klik (piksel) untuk titik & garis
const CLICK_TOLERANCE_PX = 14

// Kolom id tidak boleh ditampilkan pada popup.
const isIdField = key => {
  const k = String(key).toLowerCase().trim()

  return (
    ['id', 'fid', 'gid', 'ogc_fid', 'objectid', 'object_id', 'objid'].includes(k) ||
    /^id[_\s]/.test(k) ||
    /[_\s]id$/.test(k)
  )
}

const GEOMETRY_FIELDS = ['geom', 'geometry', 'the_geom', 'shape']

const LABEL_OVERRIDES = {
  kegiatan_o: 'Kegiatan'
}

const formatSpatialLabel = key => {
  const lower = String(key).toLowerCase()

  if (LABEL_OVERRIDES[lower]) return LABEL_OVERRIDES[lower]

  return lower
    .replaceAll('_', ' ')
    .replace(/\b\w/g, char => char.toUpperCase())
}

// Atribut klasifikasi yang dipakai untuk pewarnaan & legenda: [kolom, nilai]
function getSpatialClassEntry(layerId, properties) {
  if (layerId === 'penggunaan') {
    return (
      findProperty(properties, KEGIATAN_KEYS, KEGIATAN_PATTERNS) ||
      findProperty(properties, KETERANGAN_KEYS, KETERANGAN_PATTERNS)
    )
  }

  if (layerId === 'jalan') {
    return findProperty(properties, FUNGSI_JALAN_KEYS, FUNGSI_JALAN_PATTERNS)
  }

  if (layerId === 'toponim') {
    return findProperty(properties, TOPONIM_CLASS_KEYS, TOPONIM_CLASS_PATTERNS)
  }

  return null
}

// Nilai klasifikasi yang dipakai untuk pewarnaan & legenda.
function getSpatialClassValue(layerId, properties) {
  const entry = getSpatialClassEntry(layerId, properties)
  const value = entry ? String(entry[1]).trim() : ''

  // Nilai kosong atau hanya tanda strip ("-") dianggap tidak terklasifikasi,
  // sehingga tidak muncul di legenda.
  return /^[-–—_.\s]*$/.test(value) ? '' : value
}

// Warna untuk data yang tidak memiliki klasifikasi (kosong atau "-")
const UNCLASSIFIED_COLOR = '#9e9e9e'

function getFeatureColor(layer, feature, classColorMaps) {
  const colorMap = classColorMaps?.[layer.id]

  let hasClasses = false
  for (const key in colorMap) {
    hasClasses = true
    break
  }

  // Layer tanpa klasifikasi memakai warna layer
  if (!hasClasses) return layer.color

  const value = getSpatialClassValue(layer.id, feature?.properties)

  return value ? (colorMap[value] || layer.color) : UNCLASSIFIED_COLOR
}

// Membantu debugging jika nama kolom tidak cocok.
const warnedMissingFields = new Set()

function warnMissingFields(layerId, properties) {
  if (warnedMissingFields.has(layerId)) return

  warnedMissingFields.add(layerId)

  console.warn(
    `[${layerId}] Ada kolom yang tidak ditemukan. Kolom yang tersedia:`,
    Object.keys(properties || {})
  )
}

/*
  Baris yang ditampilkan pada popup:
  - Penggunaan Lahan : semua atribut kecuali id
  - Jaringan Jalan   : Nama Jalan + Fungsi Jalan
  - Toponimi         : semua atribut kecuali id
  Format baris: [label, nilai, apakahKelasWarna]
*/
function getSpatialPopupRows(layerId, properties) {
  if (layerId === 'jalan') {
    const nama = findProperty(properties, NAMA_JALAN_KEYS, NAMA_JALAN_PATTERNS)
    const fungsi = findProperty(properties, FUNGSI_JALAN_KEYS, FUNGSI_JALAN_PATTERNS)

    if (!nama || !fungsi) warnMissingFields(layerId, properties)

    return [
      ['Nama Jalan', nama ? nama[1] : '-', false],
      ['Fungsi Jalan', fungsi ? fungsi[1] : '-', true]
    ]
  }

  const classEntry = getSpatialClassEntry(layerId, properties)

  return Object.entries(properties || {})
    .filter(([key, value]) =>
      !isEmptyValue(value) &&
      !GEOMETRY_FIELDS.includes(key.toLowerCase()) &&
      !isIdField(key) &&
      (
        layerId !== 'penggunaan' ||
        !PENGGUNAAN_POPUP_FIELDS ||
        PENGGUNAAN_POPUP_FIELDS.includes(normalizeKey(key))
      )
    )
    .map(([key, value]) => [
      formatSpatialLabel(key),
      value,
      Boolean(classEntry) && classEntry[0] === key
    ])
}

/* ---------- HIT TEST KLIK PADA GEOMETRI ---------- */

// Memecah Multi* dan GeometryCollection menjadi geometri sederhana.
function flattenGeometry(geometry) {
  if (!geometry) return []

  switch (geometry.type) {
    case 'GeometryCollection':
      return (geometry.geometries || []).flatMap(flattenGeometry)

    case 'MultiPoint':
      return geometry.coordinates.map(coordinates => ({
        type: 'Point',
        coordinates
      }))

    case 'MultiLineString':
      return geometry.coordinates.map(coordinates => ({
        type: 'LineString',
        coordinates
      }))

    case 'MultiPolygon':
      return geometry.coordinates.map(coordinates => ({
        type: 'Polygon',
        coordinates
      }))

    default:
      return [geometry]
  }
}

// Apakah titik klik mengenai geometri (dengan toleransi untuk titik & garis).
function isPointNearGeometry(point, geometry, toleranceKm) {
  return flattenGeometry(geometry).some(part => {
    try {
      if (part.type === 'Point') {
        return (
          turf.distance(
            point,
            turf.point(part.coordinates.slice(0, 2)),
            { units: 'kilometers' }
          ) <= toleranceKm
        )
      }

      if (part.type === 'LineString') {
        const line = turf.lineString(
          part.coordinates.map(coordinate => coordinate.slice(0, 2))
        )

        return (
          Number(
            turf.nearestPointOnLine(line, point, { units: 'kilometers' })
              .properties?.dist
          ) <= toleranceKm
        )
      }

      if (part.type === 'Polygon') {
        return turf.booleanPointInPolygon(point, {
          type: 'Feature',
          properties: {},
          geometry: part
        })
      }
    } catch (error) {
      console.warn('Identifikasi fitur:', error)
    }

    return false
  })
}

/* ---------- WARNA KLASIFIKASI ---------- */

const CLASS_PALETTE = [
  '#e6194b', '#3cb44b', '#4363d8', '#f58231',
  '#911eb4', '#46f0f0', '#f032e6', '#bcf60c',
  '#008080', '#9a6324', '#800000', '#808000',
  '#000075', '#e6beff', '#fabed4', '#ffd8b1'
]

// Penggunaan lahan: warna dicocokkan dari kata kunci pada keterangan.
const LAND_USE_COLOR_RULES = [
  [/sawah/i, '#8bc34a'],
  [/permukiman|pemukiman|perumahan|rumah|kampung/i, '#e57373'],
  [/hutan/i, '#1b5e20'],
  [/kebun|perkebunan/i, '#2e7d32'],
  [/tegal|ladang|tegalan/i, '#d4a017'],
  [/semak|belukar/i, '#9ccc65'],
  [/sungai|danau|waduk|kolam|tambak|perairan|\bair\b/i, '#42a5f5'],
  [/industri|pabrik/i, '#8e24aa'],
  [/jasa|perdagangan|komersial|pasar/i, '#ff7043'],
  [/kosong|terbuka/i, '#bcaaa4'],
  [/makam|kuburan/i, '#78909c'],
  [/ibadah|masjid|gereja|pura|vihara/i, '#00897b'],
  [/pendidikan|sekolah|kampus/i, '#fbc02d'],
  [/jalan/i, '#616161']
]

// Fungsi jalan: warna dicocokkan dari kata kunci pada fungsi jalan.
const ROAD_FUNCTION_COLOR_RULES = [
  [/tol/i, '#212121'],
  [/arteri/i, '#d32f2f'],
  [/kolektor/i, '#f57c00'],
  [/lokal/i, '#1976d2'],
  [/lingkungan/i, '#388e3c'],
  [/setapak|gang|jalur/i, '#7b1fa2']
]

const CLASS_COLOR_RULES = {
  penggunaan: LAND_USE_COLOR_RULES,
  jalan: ROAD_FUNCTION_COLOR_RULES
}

/*
  Membuat peta warna { nilaiKlasifikasi: warna } untuk satu layer.
  Setiap kelas dijamin mendapat warna yang berbeda:
  1) warna dari kata kunci (jika belum dipakai kelas lain)
  2) warna dari palet cadangan
  3) warna otomatis (HSL) jika palet habis
*/
function buildClassColorMap(layerId, collection) {
  const rules = CLASS_COLOR_RULES[layerId] || []

  const values = [
    ...new Set(
      (collection?.features || [])
        .map(feature => getSpatialClassValue(layerId, feature.properties))
        .filter(Boolean)
    )
  ].sort((a, b) => a.localeCompare(b, 'id'))

  if (!values.length && collection?.features?.length) {
    console.warn(
      `[${layerId}] Kolom klasifikasi warna tidak ditemukan. Kolom yang tersedia:`,
      Object.keys(collection.features[0]?.properties || {})
    )
  }

  const colorMap = {}
  const used = new Set()

  values.forEach(value => {
    const rule = rules.find(([pattern]) => pattern.test(value))

    if (rule && !used.has(rule[1])) {
      colorMap[value] = rule[1]
      used.add(rule[1])
    }
  })

  const pool = CLASS_PALETTE.filter(color => !used.has(color))
  let poolIndex = 0
  let hueIndex = 0

  values.forEach(value => {
    if (colorMap[value]) return

    let color

    if (poolIndex < pool.length) {
      color = pool[poolIndex]
      poolIndex += 1
    } else {
      color = `hsl(${Math.round((hueIndex * 137.508) % 360)}, 65%, 50%)`
      hueIndex += 1
    }

    colorMap[value] = color
    used.add(color)
  })

  return colorMap
}

/* =================================
   COORDINATE TRACKER
================================= */

function CoordinateTracker({ setCoordinates }) {
  const lastUpdate = useRef(0)

  useMapEvents({
    mousemove(e) {
      const now = Date.now()

      if (now - lastUpdate.current < 100) return

      lastUpdate.current = now

      setCoordinates({
        lat: e.latlng.lat,
        lng: e.latlng.lng
      })
    },

    mouseout() {
      setCoordinates(null)
    }
  })

  return null
}


/* =================================
   MAP MEASUREMENT
================================= */

function MapMeasurement() {
  const map = useMap()
  const { isGuest } = useAuth()
  const [digitasiDownloading, setDigitasiDownloading] = useState(false)

  const [isOpen, setIsOpen] = useState(false)
  const [measurement, setMeasurement] = useState(null)
  const [activeTool, setActiveTool] = useState('')

  const drawnLayers = useRef([])

  // Bersihkan hasil gambar & mode gambar saat komponen di-reset/unmount
  useEffect(() => {
    return () => {
      map.pm?.disableDraw()

      drawnLayers.current.forEach(layer => {
        if (map.hasLayer(layer)) {
          map.removeLayer(layer)
        }
      })

      drawnLayers.current = []
    }
  }, [map])

  useEffect(() => {
    if (!map.pm) return

    const handleCreate = event => {
      const layer = event.layer
      const feature = layer.toGeoJSON()
      const isPolygonFeature = ['Polygon', 'MultiPolygon'].includes(feature?.geometry?.type)
      const currentPolygonCount = drawnLayers.current.filter(existing => {
        const geometryType = existing.toGeoJSON()?.geometry?.type
        return geometryType === 'Polygon' || geometryType === 'MultiPolygon'
      }).length

      if (isPolygonFeature && currentPolygonCount >= 5) {
        map.removeLayer(layer)
        alert('Maksimal 5 hasil digitasi polygon. Hapus/reset hasil sebelumnya sebelum menggambar polygon baru.')
        map.pm.disableDraw()
        setActiveTool('')
        return
      }

      drawnLayers.current.push(layer)

      try {
        if (feature.geometry.type === 'LineString') {
          const distance = turf.length(feature, {
            units: 'kilometers'
          })

          setMeasurement({
            type: 'Hasil Pengukuran Jarak',
            value: distance >= 1
              ? `${distance.toFixed(3)} km`
              : `${(distance * 1000).toFixed(2)} meter`
          })
        } else if (
          feature.geometry.type === 'Polygon' ||
          feature.geometry.type === 'MultiPolygon'
        ) {
          const area = turf.area(feature)

          const perimeter = turf.length(
            turf.polygonToLine(feature),
            { units: 'kilometers' }
          )

          setMeasurement({
            type: activeTool === 'polygon'
              ? 'Hasil Gambar Polygon'
              : 'Hasil Pengukuran Luas',
            value: formatArea(area),
            perimeter: `${(perimeter * 1000).toFixed(2)} meter`
          })
        }
      } catch (error) {
        console.error('Pengukuran:', error)

        setMeasurement({
          type: 'Hasil Pengukuran',
          value: 'Geometri tidak dapat dihitung.'
        })
      }

      map.pm.disableDraw()
      setActiveTool('')
    }

    map.on('pm:create', handleCreate)

    return () => {
      map.off('pm:create', handleCreate)
    }
  }, [map, activeTool])

  const startMeasure = type => {
    if (!map.pm) {
      alert('Fitur pengukuran belum berhasil dimuat.')
      return
    }

    map.pm.disableDraw()
    setMeasurement(null)
    setActiveTool(type)
    setIsOpen(false)

    if (type === 'line') {
      map.pm.enableDraw('Line', {
        snappable: true,
        templineStyle: {
          color: '#2878c8',
          weight: 3
        },
        hintlineStyle: {
          color: '#2878c8',
          dashArray: [5, 5]
        },
        pathOptions: {
          color: '#2878c8',
          weight: 3
        }
      })

      return
    }

    const isPolygon = type === 'polygon'
    const color = isPolygon ? '#d18a35' : '#268653'

    map.pm.enableDraw('Polygon', {
      snappable: true,
      templineStyle: { color, weight: 2 },
      hintlineStyle: {
        color,
        dashArray: [5, 5]
      },
      pathOptions: {
        color,
        fillColor: isPolygon ? '#edbd75' : '#65b985',
        fillOpacity: 0.25,
        weight: 2
      }
    })
  }

  const getDigitizedPolygons = () => drawnLayers.current
    .map(layer => layer.toGeoJSON())
    .filter(feature => ['Polygon', 'MultiPolygon'].includes(feature?.geometry?.type))

  const xmlEscape = value => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

  const ringToKml = ring => ring
    .map(([lng, lat, altitude = 0]) => `${lng},${lat},${altitude || 0}`)
    .join(' ')

  const polygonGeometryToKml = geometry => {
    const polygons = geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.coordinates
    const polygonElements = polygons.map(rings => {
      const outer = rings[0] || []
      const inner = rings.slice(1)
      return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${ringToKml(outer)}</coordinates></LinearRing></outerBoundaryIs>${inner.map(ring => `<innerBoundaryIs><LinearRing><coordinates>${ringToKml(ring)}</coordinates></LinearRing></innerBoundaryIs>`).join('')}</Polygon>`
    }).join('')

    return polygons.length > 1
      ? `<MultiGeometry>${polygonElements}</MultiGeometry>`
      : polygonElements
  }

  const consumeDigitasiQuota = async format => {
    const firebaseUser = auth.currentUser
    if (!firebaseUser) throw new Error('Sesi login tidak ditemukan. Silakan login kembali.')
    const token = await firebaseUser.getIdToken()
    const response = await fetch(`${API_URL}/downloads/consume`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ format })
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      if (response.status === 404) throw new Error('Endpoint kuota unduhan belum tersedia. Deploy backend LANDWISE terbaru terlebih dahulu.')
      throw new Error(result.detail || result.message || 'Kuota unduhan tidak dapat diverifikasi.')
    }
    return result
  }

  const downloadDigitizedPolygons = async format => {
    if (digitasiDownloading) return
    if (isGuest) {
      alert('Fitur unduhan hanya tersedia untuk akun yang terdaftar. Silakan daftar untuk menggunakan fitur ini.')
      return
    }

    const features = getDigitizedPolygons()
    if (!features.length) {
      alert('Belum ada hasil gambar polygon. Gambar polygon terlebih dahulu.')
      return
    }
    if (features.length > 5) {
      alert(`Maksimal 5 polygon dalam satu unduhan. Saat ini terdapat ${features.length} polygon.`)
      return
    }

    if (!['kml', 'pdf'].includes(format)) {
      alert('Format unduhan tidak dikenali. Pilih KML atau PDF.')
      return
    }

    setDigitasiDownloading(true)
    let objectUrl = null

    try {
      let blob
      let filename
      const dateLabel = new Date().toISOString().slice(0, 10)

      if (format === 'kml') {
        const placemarks = features.map((feature, index) => {
          const area = turf.area(feature)
          return `<Placemark><name>Digitasi Polygon ${index + 1}</name><description>Luas: ${formatArea(area)}</description><Style><LineStyle><color>ff358ad1</color><width>2</width></LineStyle><PolyStyle><color>5535ad8a</color></PolyStyle></Style>${polygonGeometryToKml(feature.geometry)}</Placemark>`
        }).join('')

        const kml = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Hasil Digitasi LANDWISE</name>${placemarks}</Document></kml>`
        blob = new Blob([kml], {
          type: 'application/vnd.google-earth.kml+xml;charset=utf-8'
        })
        filename = `LANDWISE_Digitasi_Polygon_${dateLabel}.kml`
      } else {
        const pdf = new jsPDF({
          orientation: 'portrait',
          unit: 'mm',
          format: 'a4'
        })

        const pageWidth = pdf.internal.pageSize.getWidth()
        const pageHeight = pdf.internal.pageSize.getHeight()
        const margin = 16
        const contentWidth = pageWidth - margin * 2
        const footerY = pageHeight - 9
        const reportDate = new Date().toLocaleString('id-ID', {
          dateStyle: 'long',
          timeStyle: 'short'
        })

        const addSectionTitle = (title, y) => {
          pdf.setFont('helvetica', 'bold')
          pdf.setFontSize(10)
          pdf.setTextColor(23, 79, 61)
          pdf.text(title, margin, y)
          pdf.setTextColor(0, 0, 0)
          pdf.setDrawColor(205, 215, 208)
          pdf.line(margin, y + 2, pageWidth - margin, y + 2)
          return y + 8
        }

        const addInfoRow = (label, value, y) => {
          const labelWidth = contentWidth * 0.34
          const valueWidth = contentWidth - labelWidth - 3
          const valueLines = pdf.splitTextToSize(
            String(value ?? '-'),
            valueWidth
          )
          const rowHeight = Math.max(5, valueLines.length * 4.5) + 3

          pdf.setFont('helvetica', 'bold')
          pdf.setFontSize(8)
          pdf.text(String(label), margin, y)

          pdf.setFont('helvetica', 'normal')
          pdf.setFontSize(8)
          pdf.text(valueLines, margin + labelWidth, y)

          pdf.setDrawColor(225, 230, 226)
          pdf.line(margin, y + rowHeight - 2, pageWidth - margin, y + rowHeight - 2)
          return y + rowHeight
        }

        const getPolygonParts = geometry => {
          if (geometry.type === 'Polygon') return [geometry.coordinates]
          if (geometry.type === 'MultiPolygon') return geometry.coordinates
          return []
        }

        for (const [index, feature] of features.entries()) {
          if (index > 0) pdf.addPage()

          const areaM2 = turf.area(feature)
          const perimeterKm = turf.length(
            turf.polygonToLine(feature),
            { units: 'kilometers' }
          )
          const centroid = turf.centroid(feature).geometry.coordinates
          const longitude = Number(centroid[0])
          const latitude = Number(centroid[1])
          const polygonParts = getPolygonParts(feature.geometry)
          const vertexCount = polygonParts.reduce(
            (total, polygon) => total + polygon.reduce(
              (ringTotal, ring) => ringTotal + Math.max(0, ring.length - 1),
              0
            ),
            0
          )
          const ringCount = polygonParts.reduce(
            (total, polygon) => total + polygon.length,
            0
          )

          // ---------- HALAMAN INFORMASI DAN PETA ----------
          let y = 19

          pdf.setFont('helvetica', 'bold')
          pdf.setFontSize(15)
          pdf.setTextColor(28, 54, 43)
          pdf.text('INFORMASI HASIL DIGITASI POLYGON', margin, y)
          pdf.setTextColor(0, 0, 0)

          y += 7
          pdf.setFont('helvetica', 'normal')
          pdf.setFontSize(8)
          pdf.setTextColor(100, 100, 100)
          pdf.text(`Tanggal unduh: ${reportDate}`, margin, y)
          pdf.setTextColor(0, 0, 0)

          y += 7
          pdf.setDrawColor(190, 200, 193)
          pdf.line(margin, y, pageWidth - margin, y)
          y += 8

          y = addSectionTitle('Peta Lokasi Digitasi', y)

          let mapImage = null
          try {
            mapImage = await renderParcelMapImage(feature.geometry, 'osm')
          } catch (mapError) {
            console.error('Pembuatan peta digitasi PDF:', mapError)
          }

          if (mapImage?.dataUrl) {
            const mapHeight = Math.min(contentWidth * mapImage.ratio, 105)
            const mapWidth = mapHeight / mapImage.ratio
            const mapX = margin + (contentWidth - mapWidth) / 2

            pdf.addImage(
              mapImage.dataUrl,
              'JPEG',
              mapX,
              y,
              mapWidth,
              mapHeight
            )
            pdf.setDrawColor(205, 210, 205)
            pdf.rect(mapX, y, mapWidth, mapHeight)
            y += mapHeight + 4

            pdf.setFont('helvetica', 'italic')
            pdf.setFontSize(7)
            pdf.setTextColor(105, 105, 105)
            pdf.text(
              mapImage.hasBasemap
                ? 'Polygon berwarna oranye menunjukkan hasil digitasi.'
                : 'Basemap tidak berhasil dimuat; polygon tetap ditampilkan pada peta.',
              margin,
              y
            )
            pdf.setTextColor(0, 0, 0)
            y += 7
          } else {
            pdf.setFont('helvetica', 'italic')
            pdf.setFontSize(8)
            pdf.setTextColor(150, 90, 40)
            pdf.text(
              'Peta lokasi tidak dapat dibuat, tetapi informasi geometri tetap disertakan.',
              margin,
              y
            )
            pdf.setTextColor(0, 0, 0)
            y += 10
          }

          y = addSectionTitle('Koordinat dan Informasi Geometri', y)
          y = addInfoRow('Nomor polygon', `${index + 1} dari ${features.length}`, y)
          y = addInfoRow('Tipe geometri', feature.geometry.type, y)
          y = addInfoRow('Titik pusat (lat, long)', `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`, y)
          y = addInfoRow('Format DMS', `${toDMS(latitude, 'LU', 'LS')}  ${toDMS(longitude, 'BT', 'BB')}`, y)
          y = addInfoRow('Lintang (Latitude)', latitude.toFixed(7), y)
          y = addInfoRow('Bujur (Longitude)', longitude.toFixed(7), y)
          y = addInfoRow('Sistem koordinat', 'WGS 84 (EPSG:4326)', y)
          y = addInfoRow('Luas hasil digitasi', formatArea(areaM2), y)
          y = addInfoRow('Keliling polygon', `${(perimeterKm * 1000).toFixed(2)} meter`, y)
          y = addInfoRow('Jumlah titik sudut', vertexCount.toLocaleString('id-ID'), y)
          y = addInfoRow('Jumlah cincin geometri', ringCount.toLocaleString('id-ID'), y)

          if (y < footerY - 5) {
            pdf.setFont('helvetica', 'normal')
            pdf.setFontSize(8)
            pdf.setTextColor(23, 107, 80)
            pdf.textWithLink('Buka titik pusat di Google Maps', margin, y + 2, {
              url: `https://www.google.com/maps?q=${latitude},${longitude}`
            })
            pdf.setTextColor(0, 0, 0)
          }

          // ---------- HALAMAN KOORDINAT ----------
          pdf.addPage()
          y = 20

          pdf.setFont('helvetica', 'bold')
          pdf.setFontSize(14)
          pdf.setTextColor(28, 54, 43)
          pdf.text('ATRIBUT HASIL DIGITASI POLYGON', margin, y)
          pdf.setTextColor(0, 0, 0)

          y += 7
          pdf.setFont('helvetica', 'normal')
          pdf.setFontSize(8)
          pdf.text(`Polygon ${index + 1} dari ${features.length}`, margin, y)
          y += 8

          y = addSectionTitle('Daftar Koordinat Batas Polygon', y)

          const addCoordinateHeader = () => {
            pdf.setFillColor(235, 241, 236)
            pdf.rect(margin, y - 4, contentWidth, 7, 'F')
            pdf.setFont('helvetica', 'bold')
            pdf.setFontSize(8)
            pdf.text('No.', margin + 2, y)
            pdf.text('Cincin / Bagian', margin + 16, y)
            pdf.text('Longitude', margin + 70, y)
            pdf.text('Latitude', margin + 122, y)
            y += 7
          }

          addCoordinateHeader()
          let coordinateNumber = 0

          const writeCoordinateRow = (ringLabel, coordinate) => {
            if (y > footerY - 8) {
              pdf.addPage()
              y = 20
              y = addSectionTitle('Daftar Koordinat Polygon (Lanjutan)', y)
              addCoordinateHeader()
            }

            coordinateNumber += 1
            const longitudeValue = Number(coordinate[0]).toFixed(7)
            const latitudeValue = Number(coordinate[1]).toFixed(7)

            pdf.setFont('helvetica', 'normal')
            pdf.setFontSize(8)
            pdf.text(String(coordinateNumber), margin + 2, y)
            pdf.text(ringLabel, margin + 16, y)
            pdf.text(longitudeValue, margin + 70, y)
            pdf.text(latitudeValue, margin + 122, y)

            pdf.setDrawColor(230, 233, 230)
            pdf.line(margin, y + 2, pageWidth - margin, y + 2)
            y += 7
          }

          polygonParts.forEach((polygon, polygonIndex) => {
            polygon.forEach((ring, ringIndex) => {
              const ringLabel = polygonParts.length > 1
                ? `Bagian ${polygonIndex + 1} / Cincin ${ringIndex + 1}`
                : `Cincin ${ringIndex + 1}`

              ring.forEach(coordinate => {
                writeCoordinateRow(ringLabel, coordinate)
              })
            })
          })

          if (coordinateNumber === 0) {
            pdf.setFont('helvetica', 'normal')
            pdf.setFontSize(8)
            pdf.text('Koordinat tidak tersedia.', margin, y)
          }
        }

        // Footer dan nomor halaman untuk seluruh halaman.
        const totalPages = pdf.getNumberOfPages()
        for (let page = 1; page <= totalPages; page += 1) {
          pdf.setPage(page)
          pdf.setFont('helvetica', 'normal')
          pdf.setFontSize(7)
          pdf.setTextColor(110, 110, 110)
          pdf.text(
            'LANDWISE - Land Information and Spatial Web System',
            margin,
            footerY
          )
          pdf.text(
            `Halaman ${page} dari ${totalPages}`,
            pageWidth - margin,
            footerY,
            { align: 'right' }
          )
          pdf.setTextColor(0, 0, 0)
        }

        blob = pdf.output('blob')
        filename = `LANDWISE_Digitasi_Polygon_${dateLabel}.pdf`
      }

      if (!(blob instanceof Blob) || blob.size === 0) {
        throw new Error('Berkas unduhan kosong atau gagal dibuat.')
      }

      // Verifikasi kuota sebelum memulai unduhan.
      await consumeDigitasiQuota(
        format === 'kml' ? 'digitasi-kml' : 'digitasi-pdf'
      )

      // Beri browser waktu untuk memulai unduhan sebelum URL dilepas.
      objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()

      window.setTimeout(() => {
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl)
          objectUrl = null
        }
      }, 10000)
    } catch (error) {
      console.error('Unduh hasil digitasi:', error)

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
        objectUrl = null
      }

      alert(error.message || 'Hasil digitasi gagal diunduh.')
    } finally {
      setDigitasiDownloading(false)
    }
  }

  const clearMeasurements = () => {
    map.pm?.disableDraw()

    drawnLayers.current.forEach(layer => {
      if (map.hasLayer(layer)) {
        map.removeLayer(layer)
      }
    })

    drawnLayers.current = []
    setMeasurement(null)
    setActiveTool('')
    setIsOpen(false)
  }

  return (
    <div
      className="parcel-measure-dropdown"
      onPointerDown={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
      onTouchStart={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
    >
      <button
        type="button"
        className={`parcel-measure-trigger ${activeTool ? 'active' : ''}`}
        onClick={() => setIsOpen(prev => !prev)}
      >
        <span>⌖</span>
        <span>Alat Ukur</span>
        <span className="measure-chevron">
          {isOpen ? '⌃' : '⌄'}
        </span>
      </button>

      {isOpen && (
        <div className="parcel-measure-menu">
          <button
            type="button"
            onClick={() => startMeasure('line')}
          >
            ↔ Ukur Jarak
          </button>

          <button
            type="button"
            onClick={() => startMeasure('polygon')}
          >
            ⬡ Ukur Luas / Gambar Polygon
          </button>

          <div className="measure-menu-divider" />

          <button
            type="button"
            className="measure-reset-option"
            onClick={clearMeasurements}
          >
            ↻ Reset Pengukuran
          </button>
        </div>
      )}

      {activeTool && (
        <div className="parcel-measure-hint">
          {activeTool === 'line'
            ? 'Klik titik awal dan titik berikutnya. Klik dua kali untuk menyelesaikan garis.'
            : 'Klik beberapa titik untuk membentuk polygon. Klik dua kali pada titik terakhir untuk menyelesaikan. Luas dan keliling akan dihitung otomatis.'}
        </div>
      )}

      {measurement && (
        <div className="parcel-measure-result">
          <strong>{measurement.type}</strong>
          <span>{measurement.value}</span>

          {measurement.perimeter && (
            <small>Keliling: {measurement.perimeter}</small>
          )}
          {getDigitizedPolygons().length > 0 && (
            <div className="digitasi-download-actions">
              <small>{getDigitizedPolygons().length} polygon siap diunduh (maksimal 5)</small>
              <button type="button" disabled={digitasiDownloading} onClick={() => downloadDigitizedPolygons('kml')}>
                {digitasiDownloading ? 'Menyiapkan...' : '↓ Unduh KML Polygon'}
              </button>
              <button type="button" disabled={digitasiDownloading} onClick={() => downloadDigitizedPolygons('pdf')}>
                {digitasiDownloading ? 'Menyiapkan...' : '↓ Unduh PDF Digitasi'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}


/* =================================
   UPLOAD & RESET DATA SPASIAL
================================= */

function UploadSpatialData({
  onUpload,
  onReset,
  uploadCount = 0
}) {
  const fileInput = useRef(null)

  const [uploading, setUploading] = useState(false)
  const [showMenu, setShowMenu] = useState(false)

  const parseKml = text => {
    const xml = new DOMParser().parseFromString(text, 'text/xml')

    if (xml.querySelector('parsererror')) {
      throw new Error('Dokumen KML tidak valid.')
    }

    return getFeatureCollection(kmlToGeoJSON(xml))
  }

  const handleFile = async event => {
    const file = event.target.files?.[0]
    if (!file) return

    setUploading(true)
    setShowMenu(false)

    try {
      const extension = file.name.split('.').pop().toLowerCase()
      let parsed
      let missingPrj = false

      if (['shp', 'dbf', 'shx', 'prj', 'cpg'].includes(extension)) {
        throw new Error(
          'File SHP harus dikemas dalam satu file ZIP (.shp, .dbf, .shx, dan .prj).'
        )
      }

      if (extension === 'zip') {
        const arrayBuffer = await file.arrayBuffer()
        const zip = await JSZip.loadAsync(arrayBuffer)

        const names = Object.values(zip.files)
          .filter(item => !item.dir)
          .map(item => item.name.toLowerCase())

        if (!names.some(name => name.endsWith('.shp'))) {
          throw new Error(
            'ZIP tidak berisi file .shp. Pastikan shapefile berada di dalam ZIP.'
          )
        }

        if (!names.some(name => name.endsWith('.dbf'))) {
          throw new Error(
            'ZIP tidak berisi file .dbf. Sertakan seluruh komponen shapefile.'
          )
        }

        if (!names.some(name => name.endsWith('.prj'))) {
          missingPrj = true
        }

        parsed = await shp(arrayBuffer)
      } else if (extension === 'kml') {
        parsed = parseKml(await file.text())
      } else if (extension === 'kmz') {
        const zip = await JSZip.loadAsync(file)

        const kmlFile = Object.values(zip.files).find(
          item =>
            !item.dir &&
            item.name.toLowerCase().endsWith('.kml')
        )

        if (!kmlFile) {
          throw new Error('File KMZ tidak memiliki dokumen KML.')
        }

        parsed = parseKml(await kmlFile.async('text'))
      } else {
        throw new Error(
          'Format tidak didukung. Gunakan SHP dalam ZIP, KML, atau KMZ.'
        )
      }

      let datasets = []

      if (Array.isArray(parsed)) {
        datasets = parsed.map((data, index) => ({
          name: `Layer ${index + 1}`,
          data: getFeatureCollection(data)
        }))
      } else if (
        parsed?.type === 'FeatureCollection' ||
        parsed?.type === 'Feature'
      ) {
        datasets = [{
          name: file.name,
          data: getFeatureCollection(parsed)
        }]
      } else if (parsed && typeof parsed === 'object') {
        datasets = Object.entries(parsed)
          .filter(([, data]) =>
            data && (
              data.type === 'FeatureCollection' ||
              data.type === 'Feature'
            )
          )
          .map(([name, data]) => ({
            name,
            data: getFeatureCollection(data)
          }))
      }

      if (!datasets.length) {
        throw new Error(
          'Tidak ditemukan layer spasial yang dapat dibaca.'
        )
      }

      datasets.forEach((dataset, index) => {
        onUpload({
          id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
          name: datasets.length > 1
            ? `${file.name} - ${dataset.name}`
            : file.name,
          data: dataset.data
        })
      })

      alert(
        missingPrj
          ? `${file.name} berhasil ditambahkan ke peta.\n\nCatatan: ZIP tidak berisi file .prj, sehingga koordinat dianggap WGS 84. Jika posisi data tidak sesuai, sertakan file .prj.`
          : `${file.name} berhasil ditambahkan ke peta.`
      )
    } catch (error) {
      console.error('Upload spasial:', error)
      alert(`Gagal membaca file: ${error.message}`)
    } finally {
      setUploading(false)
      event.target.value = ''
    }
  }

  const handleReset = () => {
    if (uploadCount === 0) {
      alert('Belum ada data spasial yang diunggah.')
      setShowMenu(false)
      return
    }

    const confirmed = window.confirm(
      `Hapus seluruh ${uploadCount} layer data yang sudah diunggah dari peta?`
    )

    if (!confirmed) return

    onReset()
    setShowMenu(false)

    alert('Seluruh data upload berhasil dihapus dari peta.')
  }

  return (
    <div className="parcel-upload-control">
      <input
        ref={fileInput}
        type="file"
        accept=".zip,.kml,.kmz"
        onChange={handleFile}
        hidden
      />

      <button
        type="button"
        className={`parcel-upload-button ${showMenu ? 'active' : ''}`}
        onClick={() => setShowMenu(prev => !prev)}
        disabled={uploading}
      >
        <span className="upload-icon">
          {uploading ? (
            <span className="upload-spinner"></span>
          ) : (
            <svg
              viewBox="0 0 24 24"
              width="17"
              height="17"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 16V4" />
              <path d="m7 9 5-5 5 5" />
              <path d="M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
            </svg>
          )}
        </span>

        <span className="upload-text">
          <strong>
            {uploading ? 'Memproses...' : 'Data Spasial'}
          </strong>
          <small>SHP dalam ZIP · KML · KMZ</small>
        </span>

        <span className="upload-dropdown-arrow">
          {showMenu ? '⌃' : '⌄'}
        </span>
      </button>

      {showMenu && (
        <div className="parcel-upload-menu">
          <button
            type="button"
            onClick={() => {
              setShowMenu(false)
              fileInput.current?.click()
            }}
          >
            <span>↑</span>
            <span>
              <strong>Upload SHP dalam ZIP / KML / KMZ</strong>
              <small>SHP wajib berupa ZIP (.shp, .dbf, .shx, .prj)</small>
            </span>
          </button>

          <button
            type="button"
            className="upload-reset-option"
            onClick={handleReset}
          >
            <span>↻</span>
            <span>
              <strong>Reset Data Upload</strong>
              <small>Hapus seluruh data yang diunggah</small>
            </span>
          </button>

          <div className="upload-menu-footer">
            {uploadCount} layer sedang ditampilkan
          </div>
        </div>
      )}
    </div>
  )
}


/* =================================
   PETA PERSIL UNTUK PDF
================================= */

const PDF_BASEMAP_TILES = {
  osm: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors'
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles © Esri'
  }
}

function lngLatToWorldPixel(lng, lat, zoom) {
  const scale = 256 * 2 ** zoom
  const sin = Math.sin((lat * Math.PI) / 180)

  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale
  }
}

function worldPixelToLngLat(x, y, zoom) {
  const scale = 256 * 2 ** zoom
  const lng = (x / scale) * 360 - 180
  const n = Math.PI - (2 * Math.PI * y) / scale
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n))

  return { lng, lat }
}

function loadImage(src, { cors = false, timeout = 7000 } = {}) {
  return new Promise(resolve => {
    const image = new Image()
    let finished = false

    const done = result => {
      if (finished) return
      finished = true
      resolve(result)
    }

    if (cors) image.crossOrigin = 'anonymous'

    image.onload = () => done(image)
    image.onerror = () => done(null)
    setTimeout(() => done(null), timeout)

    image.src = src
  })
}

function getPolygonRings(geometry) {
  if (!geometry) return []

  if (geometry.type === 'Polygon') return geometry.coordinates
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.flat()

  return []
}

function isLngLat(coordinate) {
  return (
    Array.isArray(coordinate) &&
    Math.abs(coordinate[0]) <= 180 &&
    Math.abs(coordinate[1]) <= 90
  )
}

// Membuat gambar peta (basemap + persil sekitar + bidang terpilih)
// Mengembalikan data URL JPEG atau null jika geometri tidak valid.
async function renderParcelMapImage(geometry, basemap = 'osm') {
  const rings = getPolygonRings(geometry)

  if (!rings.length || !isLngLat(rings[0][0])) return null

  const WIDTH = 1100
  const HEIGHT = 700

  const [minLng, minLat, maxLng, maxLat] = turf.bbox({
    type: 'Feature',
    properties: {},
    geometry
  })

  // Pilih zoom terbesar agar bidang masih muat dengan ruang di sekelilingnya
  let zoom = 18

  for (; zoom > 10; zoom -= 1) {
    const sw = lngLatToWorldPixel(minLng, minLat, zoom)
    const ne = lngLatToWorldPixel(maxLng, maxLat, zoom)

    if (
      Math.abs(ne.x - sw.x) * 1.9 <= WIDTH &&
      Math.abs(sw.y - ne.y) * 1.9 <= HEIGHT
    ) {
      break
    }
  }

  const center = lngLatToWorldPixel(
    (minLng + maxLng) / 2,
    (minLat + maxLat) / 2,
    zoom
  )

  const left = center.x - WIDTH / 2
  const top = center.y - HEIGHT / 2

  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT

  const ctx = canvas.getContext('2d')

  // Latar cadangan jika tile gagal dimuat
  ctx.fillStyle = '#eaf1e9'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  ctx.strokeStyle = 'rgba(93, 133, 99, 0.12)'
  ctx.lineWidth = 1

  for (let gx = 0; gx < WIDTH; gx += 50) {
    ctx.beginPath()
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, HEIGHT)
    ctx.stroke()
  }

  for (let gy = 0; gy < HEIGHT; gy += 50) {
    ctx.beginPath()
    ctx.moveTo(0, gy)
    ctx.lineTo(WIDTH, gy)
    ctx.stroke()
  }

  const tileSource = PDF_BASEMAP_TILES[basemap] || PDF_BASEMAP_TILES.osm
  const tileCount = 2 ** zoom

  const tileJobs = []

  for (
    let tx = Math.floor(left / 256);
    tx <= Math.floor((left + WIDTH) / 256);
    tx += 1
  ) {
    for (
      let ty = Math.floor(top / 256);
      ty <= Math.floor((top + HEIGHT) / 256);
      ty += 1
    ) {
      if (ty < 0 || ty >= tileCount) continue

      const wrappedX = ((tx % tileCount) + tileCount) % tileCount

      const url = tileSource.url
        .replace('{z}', zoom)
        .replace('{x}', wrappedX)
        .replace('{y}', ty)

      tileJobs.push(
        loadImage(url, { cors: true }).then(image => ({
          image,
          x: tx * 256 - left,
          y: ty * 256 - top
        }))
      )
    }
  }

  const tiles = await Promise.all(tileJobs)

  tiles.forEach(tile => {
    if (tile.image) ctx.drawImage(tile.image, tile.x, tile.y, 256, 256)
  })

  // Overlay WMS dihilangkan; ekspor menggunakan basemap dan bidang terpilih.

  // Bidang terpilih
  const toCanvas = ([lng, lat]) => {
    const point = lngLatToWorldPixel(lng, lat, zoom)
    return [point.x - left, point.y - top]
  }

  ctx.beginPath()

  rings.forEach(ring => {
    ring.forEach((coordinate, index) => {
      const [px, py] = toCanvas(coordinate)
      if (index === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    })
    ctx.closePath()
  })

  ctx.fillStyle = 'rgba(201, 135, 62, 0.30)'
  ctx.fill('evenodd')

  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 8
  ctx.stroke()

  ctx.strokeStyle = '#c9873e'
  ctx.lineWidth = 4
  ctx.stroke()

  // Titik batas (sudut bidang)
  const outerRing = rings[0]

  if (outerRing.length <= 40) {
    outerRing.slice(0, -1).forEach(coordinate => {
      const [px, py] = toCanvas(coordinate)

      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = '#c9873e'
      ctx.lineWidth = 3
      ctx.fillRect(px - 6, py - 6, 12, 12)
      ctx.strokeRect(px - 6, py - 6, 12, 12)
    })
  }

  // Skala
  const centerLat = (minLat + maxLat) / 2
  const metersPerPixel =
    (156543.03392 * Math.cos((centerLat * Math.PI) / 180)) / 2 ** zoom

  const niceLengths = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000]
  const targetMeters = metersPerPixel * 220

  const scaleMeters =
    [...niceLengths].reverse().find(value => value <= targetMeters) ||
    niceLengths[0]

  const scalePixels = scaleMeters / metersPerPixel

  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)'
  ctx.fillRect(18, HEIGHT - 62, scalePixels + 36, 44)

  ctx.strokeStyle = '#243b2f'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(36, HEIGHT - 32)
  ctx.lineTo(36 + scalePixels, HEIGHT - 32)
  ctx.moveTo(36, HEIGHT - 40)
  ctx.lineTo(36, HEIGHT - 28)
  ctx.moveTo(36 + scalePixels, HEIGHT - 40)
  ctx.lineTo(36 + scalePixels, HEIGHT - 28)
  ctx.stroke()

  ctx.fillStyle = '#243b2f'
  ctx.font = 'bold 20px sans-serif'
  ctx.fillText(
    scaleMeters >= 1000
      ? `${scaleMeters / 1000} km`
      : `${scaleMeters} m`,
    36,
    HEIGHT - 44
  )

  // Arah utara
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)'
  ctx.fillRect(WIDTH - 74, 18, 56, 82)

  ctx.fillStyle = '#315e46'
  ctx.beginPath()
  ctx.moveTo(WIDTH - 46, 52)
  ctx.lineTo(WIDTH - 32, 90)
  ctx.lineTo(WIDTH - 46, 82)
  ctx.lineTo(WIDTH - 60, 90)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = '#243b2f'
  ctx.font = 'bold 22px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('N', WIDTH - 46, 42)
  ctx.textAlign = 'left'

  // Atribusi basemap
  ctx.font = '16px sans-serif'

  const attributionWidth = ctx.measureText(tileSource.attribution).width

  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.fillRect(WIDTH - attributionWidth - 24, HEIGHT - 28, attributionWidth + 24, 28)

  ctx.fillStyle = '#4b5563'
  ctx.fillText(tileSource.attribution, WIDTH - attributionWidth - 12, HEIGHT - 9)

  try {
    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.9),
      ratio: HEIGHT / WIDTH,
      hasBasemap: tiles.some(tile => tile.image)
    }
  } catch (error) {
    console.error('Ekspor peta PDF:', error)
    return null
  }
}

// Mengambil geometri persil (EPSG:4326) dari GeoServer berdasarkan NOP
async function fetchParcelGeometry(properties, parcelGeoJSON) {
  const entry = Object.entries(properties || {}).find(([key]) => key.toLowerCase() === 'nop')
  if (!entry || !parcelGeoJSON?.features) return null
  const feature = parcelGeoJSON.features.find(item =>
    Object.entries(item.properties || {}).some(([key, value]) =>
      key.toLowerCase() === 'nop' && String(value ?? '').trim() === String(entry[1]).trim()
    )
  )
  return feature?.geometry || null
}

function toDMS(value, positive, negative) {
  const direction = value >= 0 ? positive : negative
  const absolute = Math.abs(value)

  const degrees = Math.floor(absolute)
  const minutesFloat = (absolute - degrees) * 60
  const minutes = Math.floor(minutesFloat)
  const seconds = ((minutesFloat - minutes) * 60).toFixed(2)

  return `${degrees}° ${minutes}' ${seconds}" ${direction}`
}


/* =================================
   DOWNLOAD INFORMASI PERSIL PDF
================================= */

async function downloadParcelPDF(
  properties,
  analysis = null,
  basemap = 'osm',
  restricted = false,
  parcelGeoJSON = null
) {
  if (!properties) return

  const excludedFields = [
    'geom',
    'geometry',
    'the_geom',
    'shape'
  ]

  const rows = Object.entries(properties).filter(([key, value]) =>
    value !== null &&
    value !== undefined &&
    value !== '' &&
    !excludedFields.includes(key.toLowerCase()) &&
    (!restricted || isGuestVisibleField(key))
  )

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  })

  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const margin = 18
  const contentWidth = pageWidth - margin * 2

  let y = 22

  const ensureSpace = needed => {
    if (y + needed > pageHeight - margin) {
      pdf.addPage()
      y = 20
    }
  }

  const sectionTitle = title => {
    ensureSpace(14)

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(11)
    pdf.setTextColor(23, 79, 61)
    pdf.text(title, margin, y)
    pdf.setTextColor(0, 0, 0)

    y += 6
  }

  const infoRow = (label, value) => {
    const valueLines = pdf.splitTextToSize(
      String(value),
      contentWidth * 0.62
    )

    const rowHeight = valueLines.length * 5 + 4

    ensureSpace(rowHeight)

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.text(label, margin, y)

    pdf.setFont('helvetica', 'normal')
    pdf.text(valueLines, margin + contentWidth * 0.36, y)

    y += rowHeight

    pdf.setDrawColor(225, 225, 225)
    pdf.line(margin, y - 2, pageWidth - margin, y - 2)
  }

  /* ---------- JUDUL ---------- */

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(15)
  pdf.text('INFORMASI BIDANG TANAH', margin, y)

  y += 8

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9)
  pdf.text(
    `Tanggal unduh: ${new Date().toLocaleString('id-ID')}`,
    margin,
    y
  )

  y += 8

  pdf.setDrawColor(190, 190, 190)
  pdf.line(margin, y, pageWidth - margin, y)

  y += 8

  /* ---------- PETA LOKASI ---------- */

  let parcelAnalysis = analysis
  let geometry = analysis?.geometry

  const geometryRings = getPolygonRings(geometry)
  const geometryValid =
    geometryRings.length > 0 && isLngLat(geometryRings[0][0])

  // Geometri belum ada / bukan lat-lon: ambil ulang dari GeoServer
  if (!geometryValid) {
    try {
      geometry = await fetchParcelGeometry(properties, parcelGeoJSON)

      if (geometry) {
        parcelAnalysis = analyzeParcelGeometry({
          type: 'Feature',
          properties: {},
          geometry
        })
      }
    } catch (error) {
      console.error('Ambil geometri persil untuk PDF:', error)
      geometry = null
    }
  }

  let map = null
  let mapError = ''

  if (geometry) {
    try {
      map = await renderParcelMapImage(geometry, basemap)

      if (!map) mapError = 'Peta tidak dapat dibuat dari geometri bidang.'
    } catch (error) {
      console.error('Render peta PDF:', error)
      mapError = 'Peta tidak dapat dibuat.'
    }
  } else {
    mapError = 'Geometri bidang tidak ditemukan sehingga peta tidak disertakan.'
  }

  if (map) {
    sectionTitle('Peta Lokasi Bidang')

    const imageHeight = contentWidth * map.ratio

    ensureSpace(imageHeight + 10)

    pdf.addImage(
      map.dataUrl,
      'JPEG',
      margin,
      y,
      contentWidth,
      imageHeight
    )

    pdf.setDrawColor(200, 200, 200)
    pdf.rect(margin, y, contentWidth, imageHeight)

    y += imageHeight + 5

    pdf.setFont('helvetica', 'italic')
    pdf.setFontSize(8)
    pdf.setTextColor(110, 110, 110)
    pdf.text(
      map.hasBasemap
        ? 'Garis oranye menandai bidang tanah terpilih.'
        : 'Peta dasar tidak dapat dimuat. Garis oranye menandai bidang tanah terpilih.',
      margin,
      y
    )
    pdf.setTextColor(0, 0, 0)

    y += 8
  } else {
    pdf.setFont('helvetica', 'italic')
    pdf.setFontSize(8)
    pdf.setTextColor(150, 90, 40)
    pdf.text(mapError, margin, y)
    pdf.setTextColor(0, 0, 0)

    y += 8
  }

  /* ---------- KOORDINAT & LOKASI ---------- */

  if (parcelAnalysis?.centroid) {
    const { latitude, longitude } = parcelAnalysis.centroid

    sectionTitle('Koordinat dan Lokasi')

    infoRow(
      'Titik pusat bidang',
      `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
    )

    infoRow(
      'Format DMS',
      `${toDMS(latitude, 'LU', 'LS')}  ${toDMS(longitude, 'BT', 'BB')}`
    )

    infoRow('Lintang (Latitude)', latitude.toFixed(6))
    infoRow('Bujur (Longitude)', longitude.toFixed(6))
    infoRow('Sistem koordinat', 'WGS 84 (EPSG:4326)')

    if (Number.isFinite(parcelAnalysis.area)) {
      infoRow('Luas hasil geometri', formatArea(parcelAnalysis.area))
    }

    if (Number.isFinite(parcelAnalysis.perimeter)) {
      infoRow(
        'Keliling bidang',
        `${(parcelAnalysis.perimeter * 1000).toFixed(2)} m`
      )
    }

    // Atribut lokasi administratif jika tersedia pada data persil
    const locationPattern =
      /(alamat|letak|lokasi|desa|kelurahan|kecamatan|kabupaten|kota|provinsi|dusun|rt|rw)/i

    rows
      .filter(([key]) => locationPattern.test(key))
      .forEach(([key, value]) => {
        infoRow(key.replaceAll('_', ' '), value)
      })

    ensureSpace(8)

    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(23, 107, 80)
    pdf.textWithLink('Buka lokasi di Google Maps', margin, y, {
      url: `https://www.google.com/maps?q=${latitude},${longitude}`
    })
    pdf.setTextColor(0, 0, 0)

    y += 10
  }

  /* ---------- ATRIBUT PERSIL ---------- */

  sectionTitle('Atribut Bidang Tanah')

  if (restricted) {
    pdf.setFont('helvetica', 'italic')
    pdf.setFontSize(8)
    pdf.setTextColor(150, 90, 40)
    pdf.text(
      'Informasi terbatas untuk Guest. Masuk dengan akun untuk data lengkap.',
      margin,
      y
    )
    pdf.setTextColor(0, 0, 0)

    y += 7
  }

  if (!rows.length) {
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.text(
      'Tidak terdapat atribut yang dapat ditampilkan.',
      margin,
      y
    )
  }

  rows.forEach(([key, value]) => {
    const label = key.replaceAll('_', ' ')
    const valueLines = pdf.splitTextToSize(
      String(value),
      contentWidth * 0.62
    )
    const labelLines = pdf.splitTextToSize(
      label,
      contentWidth * 0.30
    )

    const rowHeight =
      Math.max(labelLines.length, valueLines.length) * 5 + 4

    ensureSpace(rowHeight)

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.text(labelLines, margin, y)

    pdf.setFont('helvetica', 'normal')
    pdf.text(valueLines, margin + contentWidth * 0.36, y)

    y += rowHeight

    pdf.setDrawColor(225, 225, 225)
    pdf.line(margin, y - 2, pageWidth - margin, y - 2)
  })

  const parcelId = restricted
    ? 'persil'
    : properties.Nomor_persil ||
    properties.nomor_persil ||
    properties.NOP ||
    properties.nop ||
    'persil'

  const safeName = String(parcelId).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  )

  pdf.save(`Informasi_Persil_${safeName}.pdf`)
}



function getParcelSelectionKey(feature) {
  const properties = feature?.properties || {}
  const nop = Object.entries(properties).find(([key, value]) =>
    ['nop', 'nomor_objek_pajak', 'nomor_persil', 'fid'].includes(normalizeKey(key)) &&
    value !== null && value !== undefined && String(value).trim() !== ''
  )?.[1]

  if (nop !== undefined) return `id:${String(nop).trim()}`
  const coordinates = feature?.geometry?.coordinates
  return `geom:${JSON.stringify(coordinates || properties)}`
}

async function downloadMultipleParcelPDF(features, basemap = 'osm', restricted = false) {
  if (!Array.isArray(features) || !features.length) {
    throw new Error('Pilih minimal satu bidang tanah.')
  }
  if (features.length > 10) {
    throw new Error('Maksimal 10 bidang tanah dalam satu PDF.')
  }

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const margin = 16
  const contentWidth = pageWidth - margin * 2

  for (let index = 0; index < features.length; index += 1) {
    const feature = features[index]
    if (index > 0) pdf.addPage()

    const properties = feature?.properties || {}
    const analysis = analyzeParcelGeometry(feature)
    const excluded = ['geom', 'geometry', 'the_geom', 'shape']
    const rows = Object.entries(properties).filter(([key, value]) =>
      value !== null && value !== undefined && value !== '' &&
      !excluded.includes(key.toLowerCase()) &&
      (!restricted || isGuestVisibleField(key))
    )

    let y = 18
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(14)
    pdf.setTextColor(23, 79, 61)
    pdf.text(`INFORMASI BIDANG TANAH ${index + 1}`, margin, y)
    pdf.setTextColor(0, 0, 0)
    y += 7

    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(8)
    pdf.text(`Bidang ${index + 1} dari ${features.length} | ${new Date().toLocaleString('id-ID')}`, margin, y)
    y += 7
    pdf.setDrawColor(190, 200, 193)
    pdf.line(margin, y, pageWidth - margin, y)
    y += 7

    let map = null
    try {
      if (feature.geometry) map = await renderParcelMapImage(feature.geometry, basemap)
    } catch (error) {
      console.warn('Peta PDF persil terpilih tidak dapat dibuat:', error)
    }

    if (map?.dataUrl) {
      const imageHeight = Math.min(contentWidth * map.ratio, 105)
      if (y + imageHeight + 8 > pageHeight - 18) {
        pdf.addPage()
        y = 18
      }
      pdf.addImage(map.dataUrl, 'JPEG', margin, y, contentWidth, imageHeight)
      pdf.setDrawColor(205, 215, 208)
      pdf.rect(margin, y, contentWidth, imageHeight)
      y += imageHeight + 8
    }

    const addRow = (label, value) => {
      const labelLines = pdf.splitTextToSize(String(label), contentWidth * 0.32)
      const valueLines = pdf.splitTextToSize(String(value ?? '-'), contentWidth * 0.62)
      const rowHeight = Math.max(labelLines.length, valueLines.length) * 4.5 + 4
      if (y + rowHeight > pageHeight - 15) {
        pdf.addPage()
        y = 18
      }
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.text(labelLines, margin, y)
      pdf.setFont('helvetica', 'normal')
      pdf.text(valueLines, margin + contentWidth * 0.36, y)
      y += rowHeight
      pdf.setDrawColor(225, 230, 226)
      pdf.line(margin, y - 2, pageWidth - margin, y - 2)
    }

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(10)
    pdf.setTextColor(23, 79, 61)
    pdf.text('INFORMASI GEOMETRI', margin, y)
    pdf.setTextColor(0, 0, 0)
    y += 6

    if (analysis) {
      addRow('Luas bidang', formatArea(analysis.area))
      addRow('Keliling bidang', `${(analysis.perimeter * 1000).toFixed(2)} meter`)
      addRow('Koordinat pusat', `${analysis.centroid.latitude.toFixed(6)}, ${analysis.centroid.longitude.toFixed(6)}`)
      addRow('Sistem koordinat', 'WGS 84 (EPSG:4326)')
    }

    y += 3
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(10)
    pdf.setTextColor(23, 79, 61)
    pdf.text('ATRIBUT BIDANG TANAH', margin, y)
    pdf.setTextColor(0, 0, 0)
    y += 6

    if (restricted) {
      addRow('Keterangan', 'Informasi terbatas untuk Guest.')
    }
    rows.forEach(([key, value]) => addRow(key.replaceAll('_', ' '), value))
  }

  pdf.save(`LANDWISE_Informasi_${features.length}_Persil_${new Date().toISOString().slice(0, 10)}.pdf`)
}


function isPointInRing(point, ring) {
  const [x, y] = point
  let inside = false

  for (
    let i = 0, j = ring.length - 1;
    i < ring.length;
    j = i++
  ) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]

    const intersects =
      (yi > y) !== (yj > y) &&
      x < ((xj - xi) * (y - yi)) / (yj - yi) + xi

    if (intersects) inside = !inside
  }

  return inside
}

function isPointInGeometry(point, geometry) {
  if (!geometry) return false

  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : []

  return polygons.some(polygon => {
    const [outerRing, ...holes] = polygon

    return (
      isPointInRing(point, outerRing) &&
      !holes.some(hole => isPointInRing(point, hole))
    )
  })
}


/* =================================
   POPUP INFORMASI PERSIL
================================= */


function PersilPopup({
  persilGeoJSON,
  onSelectParcel,
  onAnalyzeParcel,
  selectedParcelKeys = [],
  onToggleParcelSelection = () => {},
  searchResultFeature,
  isVisible,
  restricted = false,
  opacity = 100,
  queryFilter = { active: false }
}) {
  const map = useMap()
  const requestId = useRef(0)

  const [popupPosition, setPopupPosition] = useState(null)
  const [properties, setProperties] = useState(null)
  const [highlight, setHighlight] = useState(null)

  // Reset informasi ketika layer persil tidak aktif
  useEffect(() => {
    if (!isVisible) {
      requestId.current += 1
      setPopupPosition(null)
      setProperties(null)
      setHighlight(null)
      onSelectParcel(null)
      onAnalyzeParcel(null)
    }
  }, [isVisible, onSelectParcel, onAnalyzeParcel])

  // Menampilkan persil hasil pencarian NOP
  useEffect(() => {
    if (!isVisible || !searchResultFeature) return

    const parcelProperties = searchResultFeature.properties || {}
    const parcelLayer = L.geoJSON(searchResultFeature)
    const bounds = parcelLayer.getBounds()

    if (!bounds.isValid()) return

    const center = bounds.getCenter()

    map.flyToBounds(bounds, {
      padding: [70, 70],
      maxZoom: 18,
      duration: 1.2
    })

    setProperties(parcelProperties)
    setPopupPosition(center)
    setHighlight(searchResultFeature.geometry || null)
    onSelectParcel(parcelProperties)

    onAnalyzeParcel(
      analyzeParcelGeometry(searchResultFeature)
    )
  }, [
    searchResultFeature,
    map,
    onSelectParcel,
    onAnalyzeParcel,
    isVisible
  ])

  const closePopup = () => {
    setPopupPosition(null)
    setProperties(null)
    setHighlight(null)
    onSelectParcel(null)
    onAnalyzeParcel(null)
  }


  // Identifikasi dilakukan pada fitur yang benar-benar diklik.
  const handleParcelFeature = (feature, layer) => {
    layer.on('click', event => {
      event.originalEvent?.stopPropagation?.()
      if (map.pm?.globalDrawModeEnabled?.() ||
          map.pm?.globalEditModeEnabled?.() ||
          map.pm?.globalRemovalModeEnabled?.()) return

      const parcelProperties = feature?.properties || {}
      if (!Object.keys(parcelProperties).length) return

      setProperties(parcelProperties)
      setPopupPosition(event.latlng)
      setHighlight(feature.geometry || null)
      onSelectParcel(parcelProperties)
      onAnalyzeParcel(analyzeParcelGeometry(feature))
    })
  }

  const nopKeys = [
    'nop',
    'NOP',
    'Nomor_NOP',
    'nomor_nop',
    'Nomor_Objek_Pajak',
    'nomor_objek_pajak',
    'Nomor_Objek_Pajak_NOP',
    'No_NOP'
  ]

  const nopKey = nopKeys.find(key =>
    properties &&
    properties[key] !== null &&
    properties[key] !== undefined &&
    String(properties[key]).trim() !== ''
  )

  const excludedFields = [
    'geom',
    'geometry',
    'the_geom',
    'shape',
    'nop'
  ]

  const visibleProperties = Object.entries(
    properties || {}
  ).filter(([key, value]) =>
    value !== null &&
    value !== undefined &&
    value !== '' &&
    !excludedFields.includes(key.toLowerCase()) &&
    (!restricted || isGuestVisibleField(key))
  )

  if (!isVisible || !persilGeoJSON) return null

  return (
    <>
      <GeoJSON
        key={`persil-features-${persilGeoJSON?.features?.length || 0}`}
        data={persilGeoJSON}
        style={feature => {
          const fillColor = getStatusHakColor(getParcelStatusHak(feature?.properties || {}))
          const matches = parcelMatchesQuery(feature?.properties || {}, queryFilter)
          return {
            color: matches ? fillColor : '#9aa0a6',
            weight: matches ? (queryFilter?.active ? 1.8 : 1) : 0.7,
            opacity: matches ? 1 : 0.38,
            fillColor: matches ? fillColor : '#aeb4bb',
            fillOpacity: (opacity / 100) * (queryFilter?.active ? (matches ? 0.62 : 0.10) : 0.42)
          }
        }}
        onEachFeature={(feature, layer) => {
          handleParcelFeature(feature, layer)
          layer.on({
            mouseover: () => {
              if (!queryFilter?.active || !parcelMatchesQuery(feature?.properties || {}, queryFilter)) return
              layer.setStyle({
                color: '#ffffff',
                weight: 4,
                opacity: 1,
                fillOpacity: Math.min(0.9, (opacity / 100) * 0.82)
              })
              layer.bringToFront?.()
            },
            mouseout: () => {
              layer.setStyle({
                color: parcelMatchesQuery(feature?.properties || {}, queryFilter)
                  ? getStatusHakColor(getParcelStatusHak(feature?.properties || {}))
                  : '#9aa0a6',
                weight: parcelMatchesQuery(feature?.properties || {}, queryFilter)
                  ? (queryFilter?.active ? 1.8 : 1) : 0.7,
                opacity: parcelMatchesQuery(feature?.properties || {}, queryFilter) ? 1 : 0.38,
                fillColor: parcelMatchesQuery(feature?.properties || {}, queryFilter)
                  ? getStatusHakColor(getParcelStatusHak(feature?.properties || {})) : '#aeb4bb',
                fillOpacity: (opacity / 100) * (queryFilter?.active
                  ? (parcelMatchesQuery(feature?.properties || {}, queryFilter) ? 0.62 : 0.10)
                  : 0.42)
              })
            }
          })
        }}
      />
      {popupPosition && properties && (
        <>
          {highlight && (
            <GeoJSON
              key={`highlight-${popupPosition.lat}-${popupPosition.lng}`}
              data={highlight}
              style={{
                className: 'parcel-selected-highlight',
                color: '#d97706',
                weight: 3,
                fillColor: '#f59e0b',
                fillOpacity: 0.25
              }}
            />
          )}

          <Popup
            position={popupPosition}
            maxWidth={340}
            minWidth={250}
            autoPan
            closeOnClick={false}
            closeButton
            eventHandlers={{
              remove: closePopup
            }}
          >
            <div className="parcel-feature-popup">
              <div className="parcel-popup-content">
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 0', marginBottom: '6px', borderBottom: '1px solid #e5e7eb', fontWeight: 700, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={selectedParcelKeys.includes(getParcelSelectionKey(
                      persilGeoJSON.features.find(item =>
                        item.properties === properties ||
                        JSON.stringify(item.properties) === JSON.stringify(properties)
                      )
                    ))}
                    onChange={() => {
                      const selectedFeature = persilGeoJSON.features.find(item =>
                        item.properties === properties ||
                        JSON.stringify(item.properties) === JSON.stringify(properties)
                      )
                      if (selectedFeature) onToggleParcelSelection(selectedFeature)
                    }}
                  />
                  Pilih bidang untuk PDF gabungan
                </label>
                {nopKey && !restricted && (
                  <div className="parcel-popup-row parcel-popup-nop">
                    <span>Nomor Objek Pajak (NOP)</span>
                    <strong>{String(properties[nopKey])}</strong>
                  </div>
                )}

                {visibleProperties.length > 0 ? (
                  visibleProperties.map(([key, value]) => (
                    <div className="parcel-popup-row" key={key}>
                      <span>{getParcelPropertyLabel(key)}</span>
                      <strong>{String(value)}</strong>
                    </div>
                  ))
                ) : !nopKey || restricted ? (
                  <div className="parcel-popup-message">
                    Atribut persil belum tersedia.
                  </div>
                ) : null}

                {restricted && (
                  <div
                    style={{
                      marginTop: '10px',
                      padding: '9px 11px',
                      borderRadius: '8px',
                      background: '#fff7ec',
                      color: '#8a5a1f',
                      fontSize: '11px',
                      lineHeight: 1.6
                    }}
                  >
                    Informasi terbatas untuk Guest. NOP, nilai pajak, dan
                    data pertanahan lengkap tersedia setelah{' '}
                    <Link
                      to="/login"
                      style={{ color: '#176b50', fontWeight: 700 }}
                    >
                      masuk atau daftar
                    </Link>
                    .
                  </div>
                )}
              </div>
            </div>
          </Popup>
        </>
      )}
    </>
  )
}


/* =================================
   POPUP TOPONIMI, PENGGUNAAN LAHAN & JALAN
================================= */

function SpatialInfoPopup({ activeLayers, spatialGeoJSON, classColorMaps }) {
  const map = useMap()
  const popupRef = useRef(null)

  const [popupPosition, setPopupPosition] = useState(null)
  const [popupData, setPopupData] = useState([])

  // Id layer yang sedang aktif (dipakai untuk membersihkan popup)
  const activeLayerIds = activeLayers.map(layer => layer.id).join('|')

  // Jika sebuah layer dimatikan, bagian popup milik layer itu ikut dihapus.
  // Jika tidak ada bagian tersisa, popup ditutup.
  useEffect(() => {
    const activeIds = activeLayerIds.split('|')

    setPopupData(prev => {
      const next = prev.filter(item => activeIds.includes(item.layerId))
      return next.length === prev.length ? prev : next
    })
  }, [activeLayerIds])

  // Sesuaikan ukuran popup setelah isinya berubah
  useEffect(() => {
    popupRef.current?.update?.()
  }, [popupData])

  useMapEvents({
    click(e) {
      const point = turf.point([e.latlng.lng, e.latlng.lat])

      // Toleransi klik dihitung dari piksel agar konsisten di semua zoom
      const metersPerPixel =
        (156543.03392 * Math.cos((e.latlng.lat * Math.PI) / 180)) /
        2 ** map.getZoom()

      const toleranceKm = (metersPerPixel * CLICK_TOLERANCE_PX) / 1000

      const found = []

      activeLayers
        .filter(layer => ['toponim', 'penggunaan', 'jalan'].includes(layer.id))
        .forEach(layer => {
          spatialGeoJSON?.[layer.id]?.features?.forEach(feature => {
            if (!feature?.geometry) return
            if (!isPointNearGeometry(point, feature.geometry, toleranceKm)) return

            found.push({
              layerName: layer.name,
              layerId: layer.id,
              properties: feature.properties || {},
              geometry: feature.geometry
            })
          })
        })

      const limited = found.slice(0, 8)

      setPopupData(limited)
      setPopupPosition(limited.length ? e.latlng : null)
    }
  })

  if (!popupPosition || popupData.length === 0) return null

  return (
    <>
      {popupData.map((item, index) => (
        <GeoJSON
          key={`spatial-highlight-${item.layerId}-${index}-${popupPosition.lat}`}
          data={item.geometry}
          style={{
            color: '#d97706',
            weight: 3,
            fillColor: '#f59e0b',
            fillOpacity: 0.25
          }}
          pointToLayer={(feature, latlng) =>
            L.circleMarker(latlng, {
              radius: 9,
              color: '#d97706',
              weight: 3,
              fillColor: '#f59e0b',
              fillOpacity: 0.35
            })
          }
        />
      ))}

      <Popup
        ref={popupRef}
        position={popupPosition}
        maxWidth={360}
        minWidth={260}
        autoPan
        closeButton
        closeOnClick={false}
        eventHandlers={{
          remove: () => {
            setPopupPosition(null)
            setPopupData([])
          }
        }}
      >
        <div className="parcel-feature-popup">
          {popupData.map((item, index) => {
            const rows = getSpatialPopupRows(item.layerId, item.properties)

            return (
              <div
                className="parcel-spatial-popup-section"
                key={`${item.layerId}-${index}`}
              >
                <div className="parcel-spatial-popup-heading">
                  {item.layerName}
                </div>

                {rows.length > 0 ? (
                  rows.map(([label, value, isClass], rowIndex) => {
                    const swatchColor = isClass
                      ? classColorMaps?.[item.layerId]?.[String(value).trim()]
                      : null

                    return (
                      <div
                        className="parcel-popup-row"
                        key={`${label}-${rowIndex}`}
                      >
                        <span>{label}</span>
                        <strong>
                          {swatchColor && (
                            <span
                              style={{
                                display: 'inline-block',
                                width: 10,
                                height: 10,
                                borderRadius: item.layerId === 'toponim' ? '50%' : 2,
                                background: swatchColor,
                                marginRight: 6,
                                border: '1px solid rgba(0,0,0,0.25)'
                              }}
                            />
                          )}
                          {String(value)}
                        </strong>
                      </div>
                    )
                  })
                ) : (
                  <div className="parcel-popup-message">
                    Atribut belum tersedia.
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Popup>
    </>
  )
}

/* =================================
   SCALE BAR
================================= */

function MapScaleControl() {
  const map = useMap()

  useEffect(() => {
    const scale = L.control.scale({
      position: 'bottomleft',
      metric: true,
      imperial: false,
      maxWidth: 120
    })

    scale.addTo(map)

    return () => scale.remove()
  }, [map])

  return null
}


/* =================================
   MAP RESET VIEW
================================= */

function MapResetView({ resetKey }) {
  const map = useMap()

  useEffect(() => {
    // Lewati render pertama, hanya jalan saat tombol Reset ditekan
    if (resetKey === 0) return

    map.closePopup()
    map.pm?.disableDraw()

    map.flyTo(INITIAL_CENTER, INITIAL_ZOOM, {
      duration: 1
    })
  }, [resetKey, map])

  return null
}


/* =================================
   MAP RESIZE HANDLER
================================= */

function MapResizeHandler() {
  const map = useMap()

  useEffect(() => {
    const mapContainer = map.getContainer()

    const refreshMap = () => {
      requestAnimationFrame(() => {
        map.invalidateSize({
          animate: false,
          pan: false
        })
      })
    }

    const observer = new ResizeObserver(refreshMap)

    observer.observe(mapContainer)
    window.addEventListener('resize', refreshMap)

    refreshMap()

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', refreshMap)
    }
  }, [map])

  return null
}


/* =================================
   MY LOCATION
================================= */

function LocationControl({ onStatus }) {
  const map = useMap()

  const [location, setLocation] = useState(null)
  const [accuracy, setAccuracy] = useState(0)

  useMapEvents({
    locationfound(e) {
      setLocation(e.latlng)
      setAccuracy(e.accuracy)

      onStatus(
        `Lokasi ditemukan • Akurasi ±${Math.round(e.accuracy)} meter`
      )

      map.flyTo(
        e.latlng,
        Math.min(Math.max(map.getZoom(), 16), MAX_ZOOM),
        { duration: 1.2 }
      )
    },

    locationerror(e) {
      onStatus(
        e.message || 'Lokasi tidak dapat ditemukan.'
      )
    }
  })

  const handleLocate = () => {
    if (!navigator.geolocation) {
      onStatus('Browser tidak mendukung Geolocation.')
      return
    }

    onStatus('Meminta izin akses lokasi...')

    map.locate({
      setView: false,
      maxZoom: MAX_ZOOM,
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0
    })
  }

  return (
    <>
      <button
        type="button"
        className="parcel-location-button"
        onClick={handleLocate}
        title="Tampilkan lokasi saya"
        aria-label="Tampilkan lokasi saya"
      >
        <span className="location-button-icon">◎</span>
        <span>Lokasi Saya</span>
      </button>

      {location && (
        <>
          <Circle
            center={location}
            radius={Math.max(accuracy, 15)}
            pathOptions={{
              color: '#36865a',
              fillColor: '#5ebd82',
              fillOpacity: 0.12,
              weight: 1
            }}
          />

          <CircleMarker
            center={location}
            radius={8}
            pathOptions={{
              color: '#ffffff',
              weight: 3,
              fillColor: '#16834b',
              fillOpacity: 1
            }}
          />
        </>
      )}
    </>
  )
}


/* =================================
   LAYER MANAGEMENT
================================= */

function LayerManagement({
  layers,
  setLayers,
  showPanel,
  setShowPanel,
  moveLayer
}) {
  // Grup dibuat langsung dari data layers.
  const layerGroups = getLayerGroups(layers)

  const [expandedGroups, setExpandedGroups] = useState({})
  const [selectedInfo, setSelectedInfo] = useState(null)

  const toggleGroup = group => {
    setExpandedGroups(prev => ({
      ...prev,
      [group]: prev[group] === false
    }))
  }

  const toggleLayer = id => {
    setLayers(prev => prev.map(layer =>
      layer.id === id
        ? { ...layer, visible: !layer.visible }
        : layer
    ))
  }

  const changeOpacity = (id, value) => {
    setLayers(prev => prev.map(layer =>
      layer.id === id
        ? { ...layer, opacity: Number(value) }
        : layer
    ))
  }

  return (
    <>
      <button
        type="button"
        className={`parcel-layer-toggle ${showPanel ? 'active' : ''}`}
        onClick={() => setShowPanel(prev => !prev)}
      >
        <span>▤</span>
        <span>Kelola Layer</span>
        <span className="layer-toggle-count">
          {layers.filter(
            layer => layer.available && layer.visible
          ).length}
        </span>
      </button>

      {showPanel && (
        <div
          className="parcel-layer-panel"
          onPointerDown={e => e.stopPropagation()}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
        >
          <div className="parcel-layer-panel-header">
            <div>
              <span className="layer-panel-eyebrow">
                LANDWISE CONTROL
              </span>
              <h3>Pengelolaan Layer</h3>
              <p>Atur tampilan dan informasi data spasial.</p>
            </div>

            <button
              type="button"
              className="layer-close-button"
              onClick={() => setShowPanel(false)}
            >
              ×
            </button>
          </div>

          <div className="layer-panel-summary">
            <div>
              <strong>{layers.length}</strong>
              <span>Total Layer</span>
            </div>

            <div>
              <strong>
                {layers.filter(layer => layer.available).length}
              </strong>
              <span>Tersedia</span>
            </div>

            <div>
              <strong>
                {layers.filter(layer => !layer.available).length}
              </strong>
              <span>Belum tersedia</span>
            </div>
          </div>

          <div className="parcel-layer-list">
            {layerGroups.map(group => {
              const groupLayers = layers.filter(
                layer => layer.group === group
              )

              const isExpanded = expandedGroups[group] !== false

              return (
                <div
                  className="parcel-layer-group"
                  key={group}
                >
                  <button
                    type="button"
                    className="parcel-layer-group-title"
                    onClick={() => toggleGroup(group)}
                  >
                    <span className="group-chevron">
                      {isExpanded ? '⌄' : '›'}
                    </span>

                    <strong>{group}</strong>

                    <span className="group-layer-count">
                      {groupLayers.length}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="parcel-layer-group-content">
                      {groupLayers.map(layer => {
                        const layerIndex = layers.findIndex(
                          item => item.id === layer.id
                        )

                        return (
                          <div
                            className="parcel-layer-item"
                            key={layer.id}
                          >
                            <div className="layer-item-main">
                              <label className="layer-checkbox-label">
                                <input
                                  type="checkbox"
                                  checked={layer.visible}
                                  disabled={!layer.available}
                                  onChange={() => toggleLayer(layer.id)}
                                />

                                <span
                                  className="layer-symbol"
                                  style={{
                                    background: layer.color,
                                    borderRadius:
                                      layer.type === 'Point'
                                        ? '50%'
                                        : '3px'
                                  }}
                                />

                                <span className="layer-name">
                                  {layer.name}
                                </span>
                              </label>

                              <div className="layer-item-actions">
                                <button
                                  type="button"
                                  title="Naikkan layer"
                                  disabled={layerIndex <= 0}
                                  onClick={e => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    moveLayer(layer.id, -1)
                                  }}
                                >
                                  ↑
                                </button>

                                <button
                                  type="button"
                                  title="Turunkan layer"
                                  disabled={
                                    layerIndex < 0 ||
                                    layerIndex >= layers.length - 1
                                  }
                                  onClick={e => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    moveLayer(layer.id, 1)
                                  }}
                                >
                                  ↓
                                </button>

                                <button
                                  type="button"
                                  title="Informasi layer"
                                  className={
                                    selectedInfo === layer.id
                                      ? 'selected'
                                      : ''
                                  }
                                  onClick={e => {
                                    e.preventDefault()
                                    e.stopPropagation()

                                    setSelectedInfo(
                                      selectedInfo === layer.id
                                        ? null
                                        : layer.id
                                    )
                                  }}
                                >
                                  ⓘ
                                </button>
                              </div>
                            </div>

                            <div className="layer-item-meta">
                              <span>{layer.type}</span>

                              <span
                                className={
                                  layer.available
                                    ? 'layer-availability available'
                                    : 'layer-availability pending'
                                }
                              >
                                {layer.available
                                  ? 'Tersedia'
                                  : 'Belum tersedia'}
                              </span>
                            </div>

                            <div className="layer-opacity-control">
                              <label>
                                Transparansi
                                <strong>{layer.opacity}%</strong>
                              </label>

                              <input
                                type="range"
                                min="0"
                                max="100"
                                step="5"
                                value={layer.opacity}
                                disabled={!layer.available}
                                onChange={e =>
                                  changeOpacity(
                                    layer.id,
                                    e.target.value
                                  )
                                }
                              />
                            </div>

                            {selectedInfo === layer.id && (
                              <div className="layer-information">
                                <div>
                                  <span>Sumber Data</span>
                                  <strong>{layer.source}</strong>
                                </div>

                                <div>
                                  <span>Tahun Data</span>
                                  <strong>{layer.year}</strong>
                                </div>

                                <div>
                                  <span>Sistem Koordinat</span>
                                  <strong>{layer.crs}</strong>
                                </div>

                                <div>
                                  <span>Tipe Geometri</span>
                                  <strong>{layer.type}</strong>
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="layer-panel-footer">
            <span className="layer-pending-dot"></span>
            Layer yang API-nya belum tersedia tidak dapat ditampilkan pada peta.
          </div>
        </div>
      )}
    </>
  )
}


function ParcelAnalysisPanel({ analysis, selectedParcel }) {
  const getParcelValue = (keys) => {
    if (!selectedParcel) return '-'

    const key = keys.find(
      item => selectedParcel[item] !== undefined &&
        selectedParcel[item] !== null &&
        selectedParcel[item] !== ''
    )

    return key ? String(selectedParcel[key]) : '-'
  }

  return (
    <aside className="parcel-analysis-panel">
      <div className="parcel-analysis-header">
        <div>
          <span>LANDWISE SPATIAL ANALYSIS</span>
          <h3>Analisis Spasial</h3>
          <p>Informasi geometris bidang tanah terpilih.</p>
        </div>
      </div>

      {!selectedParcel ? (
        <div className="parcel-analysis-empty">
          <span>⌖</span>
          <strong>Belum Ada Persil Dipilih</strong>
          <p>
            Klik bidang tanah pada peta atau cari menggunakan
            NOP untuk melihat hasil analisis.
          </p>
        </div>
      ) : (
        <>
          <div className="parcel-analysis-identity">
            <span>Nomor Objek Pajak (NOP)</span>
            <strong>
              {getParcelValue(['nop', 'NOP', 'Nomor_NOP'])}
            </strong>
          </div>

          <div className="parcel-analysis-section">
            <h4>Identitas Persil</h4>

            <div className="parcel-analysis-row">
              <span>Nomor Persil</span>
              <strong>
                {getParcelValue(['nomor_persil', 'Nomor_persil'])}
              </strong>
            </div>

            <div className="parcel-analysis-row">
              <span>Luas Atribut</span>
              <strong>
                {getParcelValue(['luas_tanah', 'Luas_tanah'])}
              </strong>
            </div>
          </div>

          <div className="parcel-analysis-section">
            <h4>Analisis Geometri</h4>

            {!analysis ? (
              <p className="parcel-analysis-unavailable">
                Geometri persil belum berhasil dianalisis.
              </p>
            ) : (
              <>
                <div className="parcel-analysis-metric">
                  <span>Luas Geometris</span>
                  <strong>
                    {(analysis.area / 10000).toFixed(4)} ha
                  </strong>
                  <small>
                    {analysis.area.toLocaleString('id-ID', {
                      maximumFractionDigits: 2
                    })} m²
                  </small>
                </div>

                <div className="parcel-analysis-metric">
                  <span>Keliling Persil</span>
                  <strong>
                    {(analysis.perimeter * 1000).toFixed(2)} m
                  </strong>
                </div>

                <div className="parcel-analysis-section">
                  <h4>Koordinat Titik Pusat</h4>

                  <div className="parcel-analysis-row">
                    <span>Longitude</span>
                    <strong>
                      {analysis.centroid.longitude.toFixed(6)}
                    </strong>
                  </div>

                  <div className="parcel-analysis-row">
                    <span>Latitude</span>
                    <strong>
                      {analysis.centroid.latitude.toFixed(6)}
                    </strong>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  )
}


/* =================================
   PANEL QUERY FILTER PERSIL
================================= */
function ParcelQueryFilter({ data, draft, setDraft, onApply, onReset, resultCount, isActive, isOpen, setIsOpen }) {
  const statusOptions = getUniqueParcelValues(data, getParcelStatusHak)
  const landUseOptions = getUniqueParcelValues(data, getParcelLandUse)

  return (
    <div className="parcel-query-wrapper">
      <button
        type="button"
        className={`parcel-toolbar-button parcel-query-trigger ${isActive ? 'active' : ''}`}
        onClick={() => setIsOpen(value => !value)}
        aria-expanded={isOpen}
      >
        <span>⌕</span> Query Filter {isActive ? '●' : ''}
      </button>

      {isOpen && (
        <div className="parcel-query-panel" onClick={event => event.stopPropagation()}>
          <div className="parcel-query-heading">
            <div>
              <strong>Filter Query Persil</strong>
              <small>Pilih satu atau beberapa kriteria</small>
            </div>
            <button type="button" className="parcel-query-close" onClick={() => setIsOpen(false)} aria-label="Tutup">×</button>
          </div>

          <div className="parcel-query-field">
            <label htmlFor="query-min-area">Rentang Luas Tanah (m²)</label>
            <div className="parcel-query-area">
              <input id="query-min-area" type="number" min="0" placeholder="Minimum" value={draft.minArea} onChange={event => setDraft(prev => ({ ...prev, minArea: event.target.value }))} />
              <span>–</span>
              <input type="number" min="0" placeholder="Maksimum" value={draft.maxArea} onChange={event => setDraft(prev => ({ ...prev, maxArea: event.target.value }))} />
            </div>
          </div>

          <div className="parcel-query-field">
            <label htmlFor="query-status-hak">Status Hak</label>
            <select id="query-status-hak" value={draft.statusHak} onChange={event => setDraft(prev => ({ ...prev, statusHak: event.target.value }))}>
              <option value="">Semua status hak</option>
              {statusOptions.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>

          <div className="parcel-query-field">
            <label htmlFor="query-land-use">Penggunaan Tanah</label>
            <select id="query-land-use" value={draft.landUse} onChange={event => setDraft(prev => ({ ...prev, landUse: event.target.value }))}>
              <option value="">Semua penggunaan tanah</option>
              {landUseOptions.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>

          <div className="parcel-query-actions">
            <button type="button" className="parcel-query-apply" onClick={onApply}>Terapkan Filter</button>
            <button type="button" className="parcel-query-reset" onClick={onReset}>Reset</button>
          </div>
          {isActive && <div className="parcel-query-result">{resultCount.toLocaleString('id-ID')} persil sesuai kriteria. Persil lainnya tetap terlihat redup.</div>}
        </div>
      )}
    </div>
  )
}


/* =================================
   MAIN PAGE
================================= */

function PetaPersil() {
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [showSearchResults, setShowSearchResults] = useState(false)
  const [searchResultFeature, setSearchResultFeature] = useState(null)

  const [showLegend, setShowLegend] = useState(true)
  const [showLayerPanel, setShowLayerPanel] = useState(false)
  const [showQueryPanel, setShowQueryPanel] = useState(false)
  const emptyParcelQuery = { minArea: '', maxArea: '', statusHak: '', landUse: '' }
  const [queryDraft, setQueryDraft] = useState(emptyParcelQuery)
  const [queryFilter, setQueryFilter] = useState({ ...emptyParcelQuery, active: false })

  const [basemap, setBasemap] = useState('osm')
  const [coordinates, setCoordinates] = useState(null)
  const [locationMessage, setLocationMessage] = useState('')
  const [selectedParcel, setSelectedParcel] = useState(null)
  const [selectedParcelAnalysis, setSelectedParcelAnalysis] = useState(null)
  const [selectedParcels, setSelectedParcels] = useState([])
  const [uploadedLayers, setUploadedLayers] = useState([])
  const [persilGeoJSON, setPersilGeoJSON] = useState(null)
  const [persilLoading, setPersilLoading] = useState(true)
  const [persilError, setPersilError] = useState('')
  const [spatialGeoJSON, setSpatialGeoJSON] = useState({})
  const { isGuest, loading: authLoading, user } = useAuth()

  const [resetKey, setResetKey] = useState(0)
  const [pdfLoading, setPdfLoading] = useState(false)

  const [layers, setLayers] = useState(
    initialLayers.map(layer => ({ ...layer }))
  )

  useEffect(() => {
    if (authLoading) return

    let cancelled = false

    const fetchPersil = async () => {
      try {
        setPersilLoading(true)
        setPersilError('')

        // Gunakan token Firebase terbaru, termasuk token Guest (anonymous).
        const firebaseUser = auth.currentUser
        const token = firebaseUser
          ? await firebaseUser.getIdToken()
          : localStorage.getItem('landwise_token')

        if (!token) {
          throw new Error('Token autentikasi belum tersedia. Silakan masuk kembali.')
        }

        const response = await fetch(
          'https://landwise-api.vercel.app/map/persil',
          {
            headers: {
              Authorization: `Bearer ${token}`
            }
          }
        )

        if (!response.ok) {
          const message = response.status === 401
            ? 'Sesi autentikasi tidak valid atau kedaluwarsa. Silakan masuk kembali.'
            : `Gagal mengambil data persil (HTTP ${response.status}).`
          throw new Error(message)
        }

        const data = await response.json()
        if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
          throw new Error('Format data persil dari API tidak valid.')
        }

        if (!cancelled) setPersilGeoJSON(data)
      } catch (error) {
        console.error('Gagal mengambil GeoJSON persil:', error)
        if (!cancelled) setPersilError(error.message || 'Gagal memuat data persil.')
      } finally {
        if (!cancelled) setPersilLoading(false)
      }
    }

    fetchPersil()

    return () => {
      cancelled = true
    }
  }, [authLoading, user?.uid])

  useEffect(() => {
    let cancelled = false
    const defs = [['penggunaan', 'Penggunaan Lahan'], ['jalan', 'Jaringan Jalan'], ['toponim', 'Toponimi']]
    Promise.all(defs.map(async ([id, label]) => {
      try { return [id, await readGeoJSONResponse(await fetch(MAP_ENDPOINTS[id]), label), null] }
      catch (error) { console.error(`Gagal memuat ${label}:`, error); return [id, null, error] }
    })).then(results => {
      if (cancelled) return
      const data = {}, failed = new Set()
      results.forEach(([id, geojson, error]) => { if (geojson) data[id] = geojson; if (error) failed.add(id) })
      setSpatialGeoJSON(data)
      setLayers(prev => prev.map(layer => ['penggunaan', 'jalan', 'toponim'].includes(layer.id)
        ? { ...layer, available: !failed.has(layer.id), visible: failed.has(layer.id) ? false : layer.visible,
            source: failed.has(layer.id) ? 'API belum tersedia' : 'LANDWISE API / PostGIS' }
        : layer))
    })
    return () => { cancelled = true }
  }, [])

  // Peta warna klasifikasi: Penggunaan Lahan (keterangan) & Jalan (fungsi jalan)
  const classColorMaps = useMemo(() => ({
    penggunaan: buildClassColorMap('penggunaan', spatialGeoJSON.penggunaan),
    jalan: buildClassColorMap('jalan', spatialGeoJSON.jalan),
    toponim: buildClassColorMap('toponim', spatialGeoJSON.toponim)
  }), [spatialGeoJSON])

  const filteredParcelCount = useMemo(() => {
    if (!persilGeoJSON?.features) return 0
    return persilGeoJSON.features.filter(feature => parcelMatchesQuery(feature.properties || {}, queryFilter)).length
  }, [persilGeoJSON, queryFilter])

  const applyParcelQuery = () => {
    const hasCriteria = Boolean(
      queryDraft.minArea !== '' || queryDraft.maxArea !== '' ||
      queryDraft.statusHak || queryDraft.landUse
    )
    if (queryDraft.minArea !== '' && queryDraft.maxArea !== '' && Number(queryDraft.minArea) > Number(queryDraft.maxArea)) {
      alert('Luas minimum tidak boleh lebih besar dari luas maksimum.')
      return
    }
    setQueryFilter({ ...queryDraft, active: hasCriteria })
    setShowQueryPanel(false)
  }

  const resetParcelQuery = () => {
    setQueryDraft({ ...emptyParcelQuery })
    setQueryFilter({ ...emptyParcelQuery, active: false })
  }

  const basemaps = {
    osm: {
      name: 'OpenStreetMap',
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors'
    },

    satellite: {
      name: 'Satellite',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attribution: 'Tiles &copy; Esri'
    }
  }

  const activeLayers = layers.filter(
    layer => layer.available && layer.visible
  )

  const handleSearch = async event => {
    event?.preventDefault()
    const keyword = search.trim()
    if (!keyword) return
    setSearchLoading(true)
    setShowSearchResults(true)
    try {
      const feature = persilGeoJSON?.features?.find(item =>
        Object.entries(item.properties || {}).some(([key, value]) =>
          key.toLowerCase() === 'nop' && String(value ?? '').trim().toLowerCase() === keyword.toLowerCase()))
      if (!feature) { setSearchResults([]); alert('Persil dengan NOP tersebut tidak ditemukan.'); return }
      setSearchResults([feature])
      setSearchResultFeature(null)
      setTimeout(() => setSearchResultFeature(feature), 50)
    } catch (error) { console.error('Pencarian persil:', error); alert('Pencarian persil gagal.') }
    finally { setSearchLoading(false) }
  }

  const selectSearchResult = feature => {
    setSearchResultFeature(feature)
    setSearch(
      feature.properties?.nop ||
      feature.properties?.NOP ||
      ''
    )
    setShowSearchResults(false)
    setSearchResults([])
  }

  const toggleSelectedParcel = feature => {
    const key = getParcelSelectionKey(feature)
    setSelectedParcels(previous => {
      const exists = previous.some(item => getParcelSelectionKey(item) === key)
      if (exists) return previous.filter(item => getParcelSelectionKey(item) !== key)
      if (previous.length >= 5) {
        alert('Maksimal 5 bidang tanah dapat dipilih untuk satu PDF gabungan.')
        return previous
      }
      return [...previous, feature]
    })
  }

  const handleDownloadPDF = async () => {
    if (pdfLoading) return

    // Jika ada beberapa persil yang dicentang, unduh sebagai satu PDF gabungan.
    if (selectedParcels.length > 0) {
      if (isGuest) {
        alert('Fitur unduhan PDF gabungan hanya tersedia untuk akun Masyarakat. Silakan login menggunakan akun Masyarakat.')
        return
      }

      setPdfLoading(true)
      try {
        await downloadMultipleParcelPDF(selectedParcels, basemap, isGuest)
      } catch (error) {
        console.error('Unduh PDF gabungan persil:', error)
        alert(error.message || 'PDF gabungan gagal dibuat. Silakan coba lagi.')
      } finally {
        setPdfLoading(false)
      }
      return
    }

    // Jika hanya satu persil yang dipilih lewat klik peta, gunakan PDF persil biasa.
    if (!selectedParcel) return

    setPdfLoading(true)
    try {
      await downloadParcelPDF(
        selectedParcel,
        selectedParcelAnalysis,
        basemap,
        isGuest,
        persilGeoJSON
      )
    } catch (error) {
      console.error('Unduh PDF persil:', error)
      alert('PDF gagal dibuat. Silakan coba lagi.')
    } finally {
      setPdfLoading(false)
    }
  }

  // Mengembalikan peta dan semua pengaturan ke kondisi awal
  const handleResetAll = () => {
    setSearch('')
    setSearchResults([])
    setShowSearchResults(false)
    setSearchResultFeature(null)

    setSelectedParcel(null)
    setSelectedParcelAnalysis(null)
    setSelectedParcels([])

    setUploadedLayers([])
    setLayers(initialLayers.map(layer => ({ ...layer })))

    setBasemap('osm')
    setShowLegend(true)
    setShowLayerPanel(false)
    setShowQueryPanel(false)
    setQueryDraft({ ...emptyParcelQuery })
    setQueryFilter({ ...emptyParcelQuery, active: false })

    setCoordinates(null)
    setLocationMessage('')

    // Remount komponen peta yang punya state internal
    // (popup, alat ukur, marker lokasi, panel layer)
    setResetKey(prev => prev + 1)
  }

  // Mengubah urutan layer dalam array utama.
  // Index yang lebih kecil akan ditampilkan di atas.
  const moveLayer = (id, direction) => {
    setLayers(prev => {
      const currentIndex = prev.findIndex(
        layer => layer.id === id
      )

      const targetIndex = currentIndex + direction

      if (
        currentIndex < 0 ||
        targetIndex < 0 ||
        targetIndex >= prev.length
      ) {
        return prev
      }

      const updated = [...prev]

      ;[updated[currentIndex], updated[targetIndex]] = [
        updated[targetIndex],
        updated[currentIndex]
      ]

      return updated
    })
  }

  return (
    <div className="parcel-page">
      <style>{`
        
        /* Query Filter ditempatkan kembali di atas tombol Kelola Layer */
        .parcel-query-wrapper {
          position: absolute;
          top: 46px;
          left: 0;
          z-index: 900;
        }

        /* Beri ruang untuk Query Filter agar tidak tertutup Kelola Layer */
        .parcel-map-container .parcel-layer-toggle {
          top: 112px !important;
          z-index: 850 !important;
        }

        /* Panah utara diturunkan agar tidak tertutup tombol Kelola Layer */
        .parcel-map-container .parcel-north-arrow {
          top: 160px !important;
          z-index: 400 !important;
        }

        .parcel-map-container .parcel-layer-panel {
          top: 160px !important;
          z-index: 880 !important;
        }

        .parcel-query-trigger.active { border-color: #28784f; color: #176b50; background: #edf7f0; }
        .parcel-query-panel { position: absolute; top: calc(100% + 9px); left: 0; z-index: 1200; width: min(330px, calc(100vw - 32px)); padding: 16px; border: 1px solid #dce5df; border-radius: 12px; background: #fff; box-shadow: 0 12px 34px rgba(20, 45, 32, .20); color: #24352b; }
        .parcel-query-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 14px; }
        .parcel-query-heading strong { display: block; font-size: 14px; }
        .parcel-query-heading small { display: block; margin-top: 3px; color: #718078; font-size: 11px; }
        .parcel-query-close { border: 0; background: transparent; color: #64746b; font-size: 22px; cursor: pointer; line-height: 1; }
        .parcel-query-field { display: grid; gap: 6px; margin-bottom: 12px; }
        .parcel-query-field label { color: #42544a; font-size: 11px; font-weight: 700; }
        .parcel-query-field input, .parcel-query-field select { box-sizing: border-box; width: 100%; min-width: 0; height: 36px; padding: 0 9px; border: 1px solid #d8e0db; border-radius: 7px; background: #fff; color: #26382e; font-size: 12px; }
        .parcel-query-area { display: flex; align-items: center; gap: 7px; }
        .parcel-query-area span { color: #849188; }
        .parcel-query-actions { display: flex; gap: 8px; margin-top: 15px; }
        .parcel-query-actions button { flex: 1; min-height: 36px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer; }
        .parcel-query-apply { border: 1px solid #176b50; background: #176b50; color: #fff; }
        .parcel-query-reset { border: 1px solid #d8e0db; background: #fff; color: #526158; }
        .parcel-query-result { margin-top: 11px; padding: 9px; border-radius: 7px; background: #f0f7f2; color: #276345; font-size: 11px; line-height: 1.5; }
        @media (max-width: 700px) {
          .parcel-query-wrapper { top: 46px; left: 0; }
          .parcel-map-container .parcel-layer-toggle { top: 112px !important; }
          .parcel-map-container .parcel-north-arrow { top: 160px !important; }
          .parcel-map-container .parcel-layer-panel { top: 160px !important; }
          .parcel-query-panel { left: auto; right: 0; }
        }
      `}</style>
      <div className="parcel-map-container">


        <MapContainer
          center={INITIAL_CENTER}
          zoom={INITIAL_ZOOM}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          scrollWheelZoom
          zoomControl={false}
          className="parcel-leaflet-map"
        >
          <TileLayer
            key={basemap}
            attribution={basemaps[basemap].attribution}
            url={basemaps[basemap].url}
            maxNativeZoom={19}
            maxZoom={MAX_ZOOM}
          />


          {activeLayers.map(layer => {
            // Layer Persil Tanah menggunakan GeoJSON dari FastAPI
            if (layer.id === 'persil') return null

            const collection = spatialGeoJSON?.[layer.id]
            if (!collection) return null

            const opacity = layer.opacity / 100

            return (
              <GeoJSON
                key={`geojson-${layer.id}-${resetKey}`}
                data={collection}
                style={feature => {
                  // Warna berdasarkan klasifikasi (keterangan / fungsi jalan)
                  const color = getFeatureColor(layer, feature, classColorMaps)

                  return {
                    color,
                    weight: layer.id === 'jalan' ? 3.5 : 1.8,
                    opacity,
                    fillColor: color,
                    fillOpacity: layer.id === 'penggunaan' ? opacity * 0.5 : opacity * 0.22
                  }
                }}
                pointToLayer={(feature, latlng) => {
                  const color = getFeatureColor(layer, feature, classColorMaps)

                  return L.circleMarker(latlng, {
                    radius: 6,
                    color: '#ffffff',
                    weight: 1.5,
                    opacity,
                    fillColor: color,
                    fillOpacity: opacity * 0.95
                  })
                }}
              />
            )
          })}


          {uploadedLayers.map(layer => (
            <GeoJSON
              key={layer.id}
              data={layer.data}
              style={{
                color: '#2878c8',
                weight: 2,
                fillColor: '#64a6dc',
                fillOpacity: 0.2
              }}
              pointToLayer={(feature, latlng) =>
                L.circleMarker(latlng, {
                  radius: 6,
                  color: '#2878c8',
                  fillColor: '#64a6dc',
                  fillOpacity: 0.9
                })
              }
            />
          ))}

          <MapResizeHandler />
          <MapResetView resetKey={resetKey} />
          <ZoomControl position="bottomright" />

          <CoordinateTracker
            setCoordinates={setCoordinates}
          />

          <PersilPopup
            key={`persil-${resetKey}`}
            persilGeoJSON={persilGeoJSON}
            onSelectParcel={setSelectedParcel}
            onAnalyzeParcel={setSelectedParcelAnalysis}
            selectedParcelKeys={selectedParcels.map(getParcelSelectionKey)}
            onToggleParcelSelection={toggleSelectedParcel}
            searchResultFeature={searchResultFeature}
            restricted={isGuest}
            isVisible={activeLayers.some(
              layer => layer.id === 'persil'
            )}
            opacity={layers.find(layer => layer.id === 'persil')?.opacity ?? 100}
            queryFilter={queryFilter}
          />

          <SpatialInfoPopup
            key={`spatial-${resetKey}`}
            activeLayers={activeLayers}
            spatialGeoJSON={spatialGeoJSON}
            classColorMaps={classColorMaps}
          />

          <MapMeasurement key={`measure-${resetKey}`} />

          <LocationControl
            key={`location-${resetKey}`}
            onStatus={setLocationMessage}
          />

          <MapScaleControl />
        </MapContainer>


        {/* TOOLBAR */}

        <section className="parcel-toolbar parcel-map-toolbar">
          <div className="parcel-search-wrapper">
            <form
              className="parcel-search"
              onSubmit={handleSearch}
            >
              <span>⌕</span>

              <input
                type="text"
                placeholder="Cari nomor persil atau NOP..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />

              <button
                type="submit"
                disabled={searchLoading || !search.trim()}
              >
                {searchLoading ? '...' : 'Cari'}
              </button>
            </form>

            {showSearchResults && (
              <div className="parcel-search-results">
                {searchLoading ? (
                  <div className="parcel-search-message">
                    Mencari data persil...
                  </div>
                ) : searchResults.length > 0 ? (
                  <>
                    <div className="parcel-search-heading">
                      Ditemukan {searchResults.length} bidang persil
                    </div>

                    {searchResults.map((feature, index) => {
                      const props = feature.properties || {}

                      return (
                        <button
                          type="button"
                          className="parcel-search-result"
                          key={`${props.id || props.nop || index}-${index}`}
                          onClick={() => selectSearchResult(feature)}
                        >
                          <strong>
                            {props.nop || 'NOP tidak tersedia'}
                          </strong>

                          <span>
                            Luas: {props.luas_tanah || '-'}
                          </span>

                          <small>
                            {props.penggunaan_tanah ||
                              'Penggunaan tanah tidak tersedia'}
                          </small>
                        </button>
                      )
                    })}
                  </>
                ) : (
                  <div className="parcel-search-message">
                    Data persil dengan NOP tersebut tidak ditemukan.
                  </div>
                )}
              </div>
            )}
          </div>

          <UploadSpatialData
            key={`upload-${resetKey}`}
            onUpload={layer =>
              setUploadedLayers(prev => [...prev, layer])
            }
            onReset={() => setUploadedLayers([])}
            uploadCount={uploadedLayers.length}
          />

          <ParcelQueryFilter
            data={persilGeoJSON}
            draft={queryDraft}
            setDraft={setQueryDraft}
            onApply={applyParcelQuery}
            onReset={resetParcelQuery}
            resultCount={filteredParcelCount}
            isActive={queryFilter.active}
            isOpen={showQueryPanel}
            setIsOpen={setShowQueryPanel}
          />

          <button
            type="button"
            className="parcel-toolbar-button"
            disabled={(!selectedParcel && selectedParcels.length === 0) || pdfLoading}
            title={
              selectedParcels.length > 0
                ? `Unduh informasi ${selectedParcels.length} persil terpilih dalam satu PDF`
                : selectedParcel
                  ? 'Unduh informasi persil sebagai PDF'
                  : 'Pilih bidang tanah terlebih dahulu'
            }
            onClick={handleDownloadPDF}
          >
            {pdfLoading
              ? 'Menyiapkan PDF...'
              : selectedParcels.length > 0
                ? `↓ PDF Info Persil (${selectedParcels.length})`
                : '↓ PDF Info Persil'}
          </button>

          <button
            type="button"
            className="parcel-toolbar-button"
            onClick={() => setShowLegend(prev => !prev)}
          >
            ☷ {showLegend
              ? 'Sembunyikan Legenda'
              : 'Legenda'}
          </button>

          <button
            type="button"
            className="parcel-toolbar-button"
            onClick={handleResetAll}
            title="Kembalikan peta dan semua pengaturan ke kondisi awal"
          >
            ↺ Reset
          </button>
        </section>


        {/* NORTH ARROW */}

        <div
          className="parcel-north-arrow"
          title="Arah utara peta"
        >
          <span className="north-label">N</span>

          <svg
            viewBox="0 0 32 42"
            width="25"
            height="34"
            aria-hidden="true"
          >
            <path
              d="M16 2 L27 35 L16 28 L5 35 Z"
              fill="#315e46"
            />
            <path
              d="M16 2 L16 28 L5 35 Z"
              fill="#8fb79a"
            />
            <path
              d="M16 28 L16 2"
              stroke="white"
              strokeWidth="1"
            />
          </svg>
        </div>


        {/* BASEMAP SWITCHER */}

        <div className="parcel-map-controls">
          <span className="parcel-map-control-label">
            BASEMAP
          </span>

          <select
            className="parcel-basemap-select"
            value={basemap}
            onChange={e => setBasemap(e.target.value)}
          >
            <option value="osm">OpenStreetMap</option>
            <option value="satellite">Satellite</option>
          </select>
        </div>


        {/* LAYER MANAGEMENT */}

        <LayerManagement
          key={`layers-${resetKey}`}
          layers={layers}
          setLayers={setLayers}
          showPanel={showLayerPanel}
          setShowPanel={setShowLayerPanel}
          moveLayer={moveLayer}
        />


        {/* LEGENDA */}

        {showLegend && (
          <div className="parcel-legend">
            <strong>Legenda Peta Persil</strong>

            {activeLayers.map(layer => {
              const classEntries = Object.entries(classColorMaps[layer.id] || {})

              return (
                <div
                  className="parcel-legend-layer"
                  key={layer.id}
                >
                  <span className="parcel-legend-layer-title">
                    {layer.name}
                  </span>

                  {layer.id === 'persil' ? (
                    <div className="parcel-legend-status-list">
                      {STATUS_HAK_LEGEND.map(item => (
                        <div className="parcel-legend-item" key={item.label}>
                          <span
                            className="legend-symbol legend-polygon"
                            style={{
                              backgroundColor: item.color,
                              opacity: layer.opacity / 100
                            }}
                          />
                          <span>{item.label}</span>
                        </div>
                      ))}
                    </div>
                  ) : classEntries.length > 0 ? (
                    // Legenda klasifikasi: Penggunaan Lahan (keterangan) & Jalan (fungsi)
                    <div
                      className="parcel-legend-status-list"
                      style={{ maxHeight: 170, overflowY: 'auto', overflowX: 'hidden', minWidth: 0 }}
                    >
                      {classEntries.map(([label, color]) => (
                        <div className="parcel-legend-item" key={label}>
                          <span
                            className="legend-symbol legend-polygon"
                            style={{
                              backgroundColor: color,
                              opacity: layer.opacity / 100,
                              borderRadius:
                                layer.id === 'jalan'
                                  ? '1px'
                                  : layer.type === 'Point'
                                    ? '50%'
                                    : '3px',
                              height: layer.id === 'jalan' ? 5 : undefined
                            }}
                          />
                          <span>{label}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="parcel-legend-item">
                      <span className="legend-symbol legend-polygon" style={{
                        backgroundColor: layer.color, opacity: layer.opacity / 100,
                        borderRadius: layer.type === 'Point' ? '50%' : '3px'
                      }} />
                      <span>{layer.name}</span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}


        {/* LOCATION STATUS */}

        {locationMessage && (
          <div className="parcel-location-message">
            <span className="parcel-status-dot"></span>
            {locationMessage}
          </div>
        )}


        {/* MAP STATUS BAR */}

        <div className="parcel-map-statusbar">
          <div className="parcel-status-item">
            <span className="coordinate-live-dot"></span>

            <strong>
              {coordinates
                ? `${coordinates.lat.toFixed(6)}, ${coordinates.lng.toFixed(6)}`
                : 'Arahkan kursor ke peta'}
            </strong>
          </div>

          <div className="parcel-status-item">
            <strong>WGS 84 / EPSG:4326</strong>
          </div>

          <div className="parcel-status-item">
            <strong>EPSG:3857</strong>
          </div>

          <div className="parcel-status-item">
            <strong>{basemaps[basemap].name}</strong>
          </div>
        </div>

      </div>
    </div>
  )
}

export default PetaPersil
