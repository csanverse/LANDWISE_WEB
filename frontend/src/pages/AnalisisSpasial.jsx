
import React, { useEffect, useMemo, useState } from 'react'
import {
  MapContainer,
  TileLayer,
  GeoJSON,
  useMap,
  useMapEvents
} from 'react-leaflet'
import L from 'leaflet'
import * as turf from '@turf/turf'
import 'leaflet/dist/leaflet.css'
import './AnalisisSpasial.css'
import useSpatialFindings from '../spatial/useSpatialFindings.js'
import FindingsPanel from '../spatial/FindingsPanel.jsx'

// ==========================================
// LANDWISE API CONFIGURATION
// ==========================================

const API_URL = (import.meta.env.VITE_API_URL || 'https://landwise-api.vercel.app').replace(/\/$/, '')
const ROAD_URL = `${API_URL}/map/jaringan-jalan`
const LANDUSE_URL = `${API_URL}/map/penggunaan-lahan`
const TOPONIMI_URL = `${API_URL}/map/toponimi`
const PERSIL_URL = `${API_URL}/map/persil`

async function readApiJson(response, label) {
  const contentType = response.headers.get('content-type') || ''
  const body = await response.text()
  if (!response.ok) {
    let detail = `HTTP ${response.status}`
    try {
      const parsed = JSON.parse(body)
      detail = parsed.detail || parsed.message || detail
    } catch {
      detail = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) || detail
    }
    throw new Error(`${label}: ${detail}`)
  }
  if (!contentType.toLowerCase().includes('json')) {
    throw new Error(`${label}: server tidak mengirim JSON. Periksa URL API dan endpoint.`)
  }
  try { return JSON.parse(body) } catch {
    throw new Error(`${label}: format JSON dari server tidak valid.`)
  }
}

async function fetchPublicGeoJson(url, label) {
  const response = await fetch(url)
  const data = await readApiJson(response, label)
  if (!Array.isArray(data?.features)) throw new Error(`${label}: data GeoJSON tidak valid.`)
  return data
}

async function fetchParcelGeoJson() {
  const token = localStorage.getItem('landwise_token')
  if (!token) throw new Error('Sesi login tidak ditemukan. Silakan login kembali untuk membuka peta persil.')
  const response = await fetch(PERSIL_URL, {
    headers: { Authorization: `Bearer ${token}` }
  })
  const data = await readApiJson(response, 'Gagal mengambil bidang tanah')
  if (!Array.isArray(data?.features)) throw new Error('Respons data persil bukan GeoJSON FeatureCollection.')
  return data
}

const INITIAL_CENTER = [-7.618974, 110.189347]
const INITIAL_ZOOM = 15

// ==========================================
// LAND USE CATEGORIES
// ==========================================

const LANDUSE_CATEGORIES = [
  'Hotel/Motel/Penginapan',
  'Industri Lainnya',
  'Jalan',
  'Kampung',
  'Kantor Pos/Ekspedisi/Logistik',
  'Kantor/Instansi Pemerintahan',
  'Masjid/Langgar/Surau',
  'Pendidikan Dasar',
  'Penggunaan Campuran',
  'Sawah',
  'Tanah Kosong Belum Diperuntukkan',
  'Tempat Rekreasi',
  'Toko',
  'Toko/Warung/Kios/Mart'
]

const LANDUSE_COLORS = [
  '#8e44ad',
  '#d35400',
  '#7f8c8d',
  '#27ae60',
  '#2980b9',
  '#34495e',
  '#16a085',
  '#f39c12',
  '#c0392b',
  '#2ecc71',
  '#bdc3c7',
  '#e84393',
  '#e67e22',
  '#f1c40f'
]

const LANDUSE_COLOR_MAP = Object.fromEntries(
  LANDUSE_CATEGORIES.map((category, index) => [
    category,
    LANDUSE_COLORS[index]
  ])
)

// ==========================================
// TOPONYM COLORS
// ==========================================

const TOPONYM_COLORS = {
  'Kesehatan': '#e74c3c',
  'Pendidikan': '#3498db',
  'Perkantoran': '#8e44ad',
  'Perdagangan dan Jasa': '#f39c12',
  'Pariwisata dan Hiburan': '#1abc9c',
  'RTH dan Sejenis': '#27ae60',
  'Peternakan': '#795548',
  'Fasilitas Umum dan Sosial': '#34495e',
  'default': '#64748b'
}

function getToponymColor(properties = {}) {
  const type = String(properties.JENIS || '').trim()
  const mainType = String(properties.JENIS_UTAM || '').trim()

  return (
    TOPONYM_COLORS[type] ||
    TOPONYM_COLORS[mainType] ||
    TOPONYM_COLORS.default
  )
}

// ==========================================
// ANALYSIS MENU
// ==========================================

const analysisMenus = [
  {
    id: 'geometri',
    title: 'Geometri Persil',
    subtitle: 'Karakteristik geometris bidang tanah',
    icon: '◈'
  },
  {
    id: 'aksesibilitas',
    title: 'Aksesibilitas',
    subtitle: 'Keterjangkauan terhadap jaringan jalan',
    icon: '⌖'
  },
  {
    id: 'penggunaan',
    title: 'Penggunaan Lahan',
    subtitle: 'Karakteristik pemanfaatan tanah',
    icon: '▧'
  },
  {
    id: 'fasilitas',
    title: 'Kedekatan Fasilitas',
    subtitle: 'Jarak terhadap objek toponimi',
    icon: '⌂'
  }
]

// ==========================================
// FORMAT NUMBER
// ==========================================

function formatNumber(value, decimals = 2) {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(Number(value))
  ) {
    return '-'
  }

  return Number(value).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })
}

// ==========================================
// ROAD DATA VALIDATION
// ==========================================

function getValidRoadSegments(roads) {
  if (!roads?.features?.length) return []

  const segments = []

  roads.features.forEach((feature, featureIndex) => {
    if (!feature?.geometry) return

    const geometry = feature.geometry
    let lineCoordinates = []

    if (geometry.type === 'LineString') {
      lineCoordinates = [geometry.coordinates]
    } else if (geometry.type === 'MultiLineString') {
      lineCoordinates = geometry.coordinates
    } else {
      return
    }

    lineCoordinates.forEach((coordinates, segmentIndex) => {
      if (!Array.isArray(coordinates) || coordinates.length < 2) {
        return
      }

      const cleanCoordinates = coordinates
        .filter(
          coordinate =>
            Array.isArray(coordinate) &&
            Number.isFinite(Number(coordinate[0])) &&
            Number.isFinite(Number(coordinate[1]))
        )
        .map(coordinate => [
          Number(coordinate[0]),
          Number(coordinate[1])
        ])

      if (cleanCoordinates.length < 2) return

      const uniqueCoordinates = new Set(
        cleanCoordinates.map(
          coordinate => `${coordinate[0]},${coordinate[1]}`
        )
      )

      if (uniqueCoordinates.size < 2) return

      try {
        segments.push(
          turf.lineString(cleanCoordinates, {
            ...(feature.properties || {}),
            _roadFeatureId: feature.id || featureIndex,
            _segmentIndex: segmentIndex
          })
        )
      } catch (error) {
        console.warn('Ruas jalan tidak valid:', error)
      }
    })
  })

  return segments
}

// ==========================================
// GEOMETRY ANALYSIS
// ==========================================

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
      areaHectares: area / 10000,
      perimeter,
      perimeterMeters: perimeter * 1000,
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

// ==========================================
// ACCESSIBILITY ANALYSIS
// ==========================================

function analyzeParcelAccessibility(parcel, roads) {
  if (!parcel?.geometry || !roads?.features?.length) {
    return null
  }

  try {
    const centroid = turf.centroid(parcel)
    const roadSegments = getValidRoadSegments(roads)

    if (!roadSegments.length) return null

    let nearestResult = null

    roadSegments.forEach(segment => {
      try {
        const nearestPoint = turf.nearestPointOnLine(
          segment,
          centroid,
          { units: 'kilometers' }
        )

        const distance = turf.distance(
          centroid,
          nearestPoint,
          { units: 'kilometers' }
        )

        if (!Number.isFinite(distance)) return

        if (
          !nearestResult ||
          distance < nearestResult.distanceKm
        ) {
          nearestResult = {
            distanceKm: distance,
            distanceMeters: distance * 1000,
            road: segment,
            nearestPoint
          }
        }
      } catch (error) {
        console.warn('Gagal menganalisis ruas jalan:', error)
      }
    })

    if (!nearestResult) return null

    const connector = turf.lineString([
      centroid.geometry.coordinates,
      nearestResult.nearestPoint.geometry.coordinates
    ])

    return {
      distanceKm: nearestResult.distanceKm,
      distanceMeters: nearestResult.distanceMeters,
      roadFunction:
        nearestResult.road.properties?.Fungsi_Jal || '-',
      roadName:
        nearestResult.road.properties?.Nama || 'Tidak bernama',
      nearestRoad: nearestResult.road,
      centroid,
      nearestPoint: nearestResult.nearestPoint,
      connector
    }
  } catch (error) {
    console.error('Analisis aksesibilitas:', error)
    return null
  }
}

// ==========================================
// LAND USE GEOMETRY VALIDATION
// ==========================================

function getValidLanduseFeatures(landuse) {
  if (!landuse?.features?.length) return []

  return landuse.features.filter(feature => {
    const geometry = feature?.geometry

    if (!geometry) return false

    return (
      (
        geometry.type === 'Polygon' ||
        geometry.type === 'MultiPolygon'
      ) &&
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length > 0
    )
  })
}

// ==========================================
// LAND USE INTERSECTION
// ==========================================

function intersectFeatures(featureA, featureB) {
  try {
    return turf.intersect(
      turf.featureCollection([featureA, featureB])
    )
  } catch (error) {
    console.warn('Intersection gagal:', error)
    return null
  }
}

function analyzeParcelLanduse(parcel, landuse) {
  if (!parcel?.geometry || !landuse?.features?.length) {
    return null
  }

  try {
    const parcelArea = turf.area(parcel)

    if (!Number.isFinite(parcelArea) || parcelArea <= 0) {
      return null
    }

    const validFeatures = getValidLanduseFeatures(landuse)
    const categoryAreas = {}

    LANDUSE_CATEGORIES.forEach(category => {
      categoryAreas[category] = 0
    })

    let intersectedCount = 0

    validFeatures.forEach(landuseFeature => {
      const category =
        landuseFeature.properties?.Keterangan

      if (!category || !(category in categoryAreas)) {
        return
      }

      const intersection = intersectFeatures(
        parcel,
        landuseFeature
      )

      if (!intersection?.geometry) return

      const intersectionArea = turf.area(intersection)

      if (
        !Number.isFinite(intersectionArea) ||
        intersectionArea <= 0
      ) {
        return
      }

      categoryAreas[category] += intersectionArea
      intersectedCount += 1
    })

    const results = LANDUSE_CATEGORIES
      .map(category => {
        const area = categoryAreas[category]

        return {
          category,
          area,
          percentage: (area / parcelArea) * 100,
          color: LANDUSE_COLOR_MAP[category]
        }
      })
      .filter(item => item.area > 0)
      .sort((a, b) => b.area - a.area)

    const totalIntersectedArea = results.reduce(
      (total, item) => total + item.area,
      0
    )

    const dominantCategory = results[0] || null

    return {
      parcelArea,
      results,
      dominantCategory,
      totalIntersectedArea,
      totalPercentage:
        (totalIntersectedArea / parcelArea) * 100,
      uncoveredArea: Math.max(
        parcelArea - totalIntersectedArea,
        0
      ),
      intersectedCount
    }
  } catch (error) {
    console.error('Analisis penggunaan lahan:', error)
    return null
  }
}

// ==========================================
// TOPONYM DATA VALIDATION
// ==========================================

function getValidFacilityFeatures(toponimi) {
  if (!toponimi?.features?.length) return []

  const facilities = []

  toponimi.features.forEach((feature, featureIndex) => {
    if (!feature?.geometry) return

    const geometry = feature.geometry
    let coordinates = []

    if (geometry.type === 'Point') {
      coordinates = [geometry.coordinates]
    } else if (geometry.type === 'MultiPoint') {
      coordinates = geometry.coordinates || []
    } else {
      return
    }

    coordinates.forEach((coordinate, pointIndex) => {
      if (
        !Array.isArray(coordinate) ||
        !Number.isFinite(Number(coordinate[0])) ||
        !Number.isFinite(Number(coordinate[1]))
      ) {
        return
      }

      try {
        facilities.push(
          turf.point(
            [
              Number(coordinate[0]),
              Number(coordinate[1])
            ],
            {
              ...(feature.properties || {}),
              _facilityId: feature.id || featureIndex,
              _pointIndex: pointIndex
            }
          )
        )
      } catch (error) {
        console.warn('Titik toponimi tidak valid:', error)
      }
    })
  })

  return facilities
}

// ==========================================
// FACILITY PROXIMITY ANALYSIS
// ==========================================

function analyzeParcelFacilities(parcel, toponimi) {
  if (!parcel?.geometry || !toponimi?.features?.length) {
    return null
  }

  try {
    const centroid = turf.centroid(parcel)
    const facilities = getValidFacilityFeatures(toponimi)

    if (!facilities.length) return null

    const results = facilities
      .map(facility => {
        try {
          const distanceKm = turf.distance(
            centroid,
            facility,
            { units: 'kilometers' }
          )

          if (!Number.isFinite(distanceKm)) return null

          const connector = turf.lineString([
            centroid.geometry.coordinates,
            facility.geometry.coordinates
          ])

          return {
            name:
              facility.properties?.NAMA_OBJEK ||
              'Tidak bernama',

            mainType:
              facility.properties?.JENIS_UTAM ||
              'Tidak diklasifikasikan',

            type:
              facility.properties?.JENIS ||
              'Tidak diketahui',

            classification:
              facility.properties?.KLASIFIKAS || '-',

            activity:
              facility.properties?.KEGIATAN_O || '-',

            infrastructure:
              facility.properties?.PRASARANA || '-',

            activityInfrastructure:
              facility.properties?.PRA_KEGIAT || '-',

            distanceKm,
            distanceMeters: distanceKm * 1000,
            point: facility,
            connector
          }
        } catch (error) {
          console.warn('Gagal menghitung jarak fasilitas:', error)
          return null
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.distanceMeters - b.distanceMeters)

    if (!results.length) return null

    const groupedResults = {}

    results.forEach(item => {
      const category = item.mainType

      if (!groupedResults[category]) {
        groupedResults[category] = []
      }

      groupedResults[category].push(item)
    })

    return {
      centroid,
      totalFacilities: results.length,
      nearestFacility: results[0],
      results,
      groupedResults
    }
  } catch (error) {
    console.error('Analisis kedekatan fasilitas:', error)
    return null
  }
}

// ==========================================
// MAP AUTO ZOOM TO SELECTED PARCEL
// ==========================================

function FitParcelBounds({ feature }) {
  const map = useMap()

  useEffect(() => {
    if (!feature?.geometry) return

    try {
      const bounds = L.geoJSON(feature).getBounds()

      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          padding: [50, 50],
          maxZoom: 18,
          animate: true
        })
      }
    } catch (error) {
      console.error('Gagal mengatur tampilan persil:', error)
    }
  }, [feature, map])

  return null
}

// ==========================================
// MAP RESET CONTROLLER
// ==========================================

function MapResetController() {
  const map = useMap()

  useEffect(() => {
    const resetMap = () => {
      map.stop()
      map.setView(INITIAL_CENTER, INITIAL_ZOOM, {
        animate: true
      })
    }

    window.addEventListener('landwise-reset-map', resetMap)

    return () => {
      window.removeEventListener('landwise-reset-map', resetMap)
    }
  }, [map])

  return null
}


// ==========================================
// MAP COORDINATE TRACKER
// ==========================================

function MapCoordinateTracker({ onCoordinateChange }) {
  useMapEvents({
    mousemove(event) {
      onCoordinateChange({
        latitude: event.latlng.lat,
        longitude: event.latlng.lng
      })
    },
    mouseout() {
      onCoordinateChange(null)
    }
  })

  return null
}

// ==========================================
// MAP BASEMAP
// ==========================================

function MapPaneSetup() {
  const map = useMap()

  useEffect(() => {
    const panes = [
      ['parcelPane', 620],
      ['landusePane', 630],
      ['roadPane', 640],
      ['facilityPane', 650],
      ['analysisResultPane', 660]
    ]

    panes.forEach(([name, zIndex]) => {
      if (!map.getPane(name)) map.createPane(name)
      map.getPane(name).style.zIndex = String(zIndex)
    })
  }, [map])

  return null
}

function MapBasemap({ basemap }) {
  if (basemap === 'satellite') {
    return (
      <TileLayer
        attribution='Tiles &copy; Esri'
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        maxZoom={18}
      />
    )
  }

  return (
    <TileLayer
      attribution='&copy; OpenStreetMap contributors'
      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      maxZoom={18}
    />
  )
}


// ==========================================
// MAP CLICK - GET FEATURE INFO
// ==========================================

function ParcelMapClick() {
  // Persil dipilih langsung dari layer GeoJSON, tanpa WMS GetFeatureInfo.
  return null
}

// ==========================================
// PARCEL ATTRIBUTE COMPONENT
// ==========================================

function ParcelAttributes({ properties }) {
  if (!properties) return null

  const entries = Object.entries(properties).filter(
    ([key, value]) =>
      value !== null &&
      value !== undefined &&
      key.toLowerCase() !== 'geometry'
  )

  if (!entries.length) {
    return (
      <p className="spatial-muted">
        Tidak ada atribut tersedia.
      </p>
    )
  }

  return (
    <div className="spatial-attribute-list">
      {entries.map(([key, value]) => (
        <div className="spatial-attribute-item" key={key}>
          <span>{key.replaceAll('_', ' ')}</span>
          <strong>{String(value)}</strong>
        </div>
      ))}
    </div>
  )
}

// ==========================================
// ROAD NETWORK LAYER
// ==========================================


function RoadNetworkLayer({ roads, opacity = 1 }) {
  const validRoads = useMemo(() => ({
    type: 'FeatureCollection',
    features: getValidRoadSegments(roads)
  }), [roads])

  if (!validRoads.features.length) return null

  const roadStyle = feature => {
    const roadFunction = feature.properties?.Fungsi_Jal

    return roadFunction === 'Jalan Lokal'
      ? {
          color: '#d97706',
          weight: 4,
          opacity
        }
      : {
          color: '#2878b8',
          weight: 2.5,
          opacity
        }
  }

  return (
    <GeoJSON
      key="landwise-road-network"
      data={validRoads}
      pane="roadPane"
      interactive={false}
      style={roadStyle}
    />
  )
}


// ==========================================
// LAND USE MAP LAYER (VISUAL ONLY; PARCEL LAYER REMAINS CLICKABLE)
// ==========================================


function LanduseMapLayer({ landuse, opacity = 0.45 }) {
  const validLanduse = useMemo(() => ({
    type: 'FeatureCollection',
    features: getValidLanduseFeatures(landuse)
  }), [landuse])

  if (!validLanduse.features.length) return null

  const landuseStyle = feature => {
    const category = feature.properties?.Keterangan
    const color = LANDUSE_COLOR_MAP[category] || '#64748b'

    return {
      color,
      weight: 1,
      opacity: Math.min(opacity + 0.4, 1),
      fillColor: color,
      fillOpacity: opacity
    }
  }

  return (
    <GeoJSON
      key="landwise-landuse-layer"
      data={validLanduse}
      pane="landusePane"
      interactive={false}
      style={landuseStyle}
    />
  )
}


// ==========================================
// LAND USE LEGEND
// ==========================================

function LanduseLegend() {
  return (
    <div className="spatial-landuse-legend">
      <strong>Legenda</strong>

      <div className="spatial-landuse-legend-grid">
        {LANDUSE_CATEGORIES.map(category => (
          <div
            className="spatial-landuse-legend-item"
            key={category}
          >
            <span
              style={{
                backgroundColor: LANDUSE_COLOR_MAP[category]
              }}
            />
            {category}
          </div>
        ))}
      </div>
    </div>
  )
}

// Membuat key unik dari koordinat agar layer GeoJSON dibuat ulang
// setiap kali geometrinya berubah (GeoJSON react-leaflet tidak
// memperbarui diri saat prop data berubah, hanya saat key berubah).
function geometryKey(prefix, feature) {
  const coordinates = feature?.geometry?.coordinates

  return `${prefix}-${JSON.stringify(coordinates)}`
}

// ==========================================
// ACCESSIBILITY CONNECTOR
// ==========================================

function AccessibilityConnector({ result }) {
  if (!result?.connector) return null

  return (
    <>
      <GeoJSON
        key={geometryKey('accessibility-connector', result.connector)}
        data={result.connector}
        pane="analysisResultPane"
        style={{
          color: '#3f39e6',
          weight: 3,
          dashArray: '7, 7',
          opacity: 1
        }}
      />

      <GeoJSON
        key={geometryKey('accessibility-nearest-point', result.nearestPoint)}
        data={result.nearestPoint}
        pane="analysisResultPane"
        pointToLayer={(feature, latlng) =>
          L.circleMarker(latlng, {
            radius: 6,
            color: '#ffffff',
            weight: 2,
            fillColor: '#3f39e6',
            fillOpacity: 1
          })
        }
      />
    </>
  )
}

// ==========================================
// FACILITY MAP LAYER
// ==========================================

function FacilityMapLayer({ toponimi, result, opacity = 1 }) {
  const facilityFeatures = useMemo(
    () => getValidFacilityFeatures(toponimi),
    [toponimi]
  )

  const facilityCollection = useMemo(() => ({
    type: 'FeatureCollection',
    features: facilityFeatures
  }), [facilityFeatures])

  if (!facilityFeatures.length) return null

  return (
    <>
      {/* ALL TOPONYM POINTS */}

      <GeoJSON
        key="landwise-toponym-points"
        data={facilityCollection}
        pane="facilityPane"
        pointToLayer={(feature, latlng) => {
          const color = getToponymColor(feature.properties)

          return L.circleMarker(latlng, {
            radius: 6,
            color: '#ffffff',
            weight: 1.5,
            fillColor: color,
            fillOpacity: opacity
          })
        }}
        onEachFeature={(feature, layer) => {
          const properties = feature.properties || {}

          const popupContent = document.createElement('div')
          const title = document.createElement('strong')
          const classification = document.createElement('div')
          const type = document.createElement('div')
          const activity = document.createElement('div')

          title.textContent =
            properties.NAMA_OBJEK || 'Objek tanpa nama'

          classification.textContent =
            properties.KLASIFIKAS || '-'

          type.textContent =
            `Jenis: ${properties.JENIS || '-'}`

          activity.textContent =
            `Aktivitas: ${properties.KEGIATAN_O || '-'}`

          popupContent.appendChild(title)
          popupContent.appendChild(classification)
          popupContent.appendChild(type)
          popupContent.appendChild(activity)

          layer.bindPopup(popupContent)
        }}
      />

      {/* NEAREST FACILITY CONNECTOR */}

      {result?.nearestFacility?.connector && (
        <>
          <GeoJSON
            key={geometryKey(
              'nearest-facility-connector',
              result.nearestFacility.connector
            )}
            data={result.nearestFacility.connector}
            pane="analysisResultPane"
            style={{
              color: '#7c3aed',
              weight: 3,
              dashArray: '7, 7',
              opacity: 1
            }}
          />

          <GeoJSON
            key={geometryKey(
              'nearest-facility-marker',
              result.nearestFacility.point
            )}
            data={result.nearestFacility.point}
            pane="analysisResultPane"
            pointToLayer={(feature, latlng) =>
              L.circleMarker(latlng, {
                radius: 9,
                color: '#ffffff',
                weight: 2,
                fillColor: '#7c3aed',
                fillOpacity: opacity
              })
            }
          />
        </>
      )}
    </>
  )
}

// ==========================================
// LAND USE RESULT COMPONENT
// ==========================================

function LanduseResult({ result, loading, error }) {
  if (loading) {
    return (
      <p className="spatial-muted">
        Sedang menghitung irisan penggunaan lahan dengan persil...
      </p>
    )
  }

  if (error) {
    return <p className="spatial-muted">{error}</p>
  }

  if (!result) {
    return (
      <p className="spatial-muted">
        Hasil analisis penggunaan lahan belum tersedia.
      </p>
    )
  }

  if (!result.results.length) {
    return (
      <p className="spatial-muted">
        Tidak ditemukan irisan antara persil dan data penggunaan lahan.
      </p>
    )
  }

  return (
    <>
      <div className="spatial-landuse-dominant">
        <span>Kategori Penggunaan Lahan Dominan</span>
        <strong>{result.dominantCategory.category}</strong>
        <small>
          {formatNumber(result.dominantCategory.percentage)}%
          {' '}dari luas persil
        </small>
      </div>

      <div className="spatial-landuse-summary">
        <div>
          <span>Luas Persil</span>
          <strong>{formatNumber(result.parcelArea)} m²</strong>
        </div>

        <div>
          <span>Luas Teridentifikasi</span>
          <strong>{formatNumber(result.totalIntersectedArea)} m²</strong>
        </div>

        <div>
          <span>Persentase Teridentifikasi</span>
          <strong>{formatNumber(result.totalPercentage)}%</strong>
        </div>
      </div>

      <div className="spatial-landuse-list">
        <strong className="spatial-landuse-list-title">
          Rincian Penggunaan Lahan
        </strong>

        {result.results.map(item => (
          <div
            className="spatial-landuse-item"
            key={item.category}
          >
            <div className="spatial-landuse-item-heading">
              <span>
                <i style={{ backgroundColor: item.color }} />
                {item.category}
              </span>

              <strong>{formatNumber(item.percentage)}%</strong>
            </div>

            <div className="spatial-landuse-progress">
              <span
                style={{
                  width: `${Math.min(item.percentage, 100)}%`,
                  backgroundColor: item.color
                }}
              />
            </div>

            <small>{formatNumber(item.area)} m²</small>
          </div>
        ))}
      </div>

      <div className="spatial-landuse-note">
        Luas kategori dihitung dari irisan geometri persil
        dengan poligon penggunaan lahan. Area yang tidak
        teridentifikasi ditampilkan sebagai bagian yang belum
        tercakup oleh hasil irisan.
      </div>
    </>
  )
}

// ==========================================
// FACILITY RESULT COMPONENT
// ==========================================

function FacilityResult({ result, loading, error }) {
  if (loading) {
    return (
      <p className="spatial-muted">
        Sedang menghitung jarak ke objek toponimi terdekat...
      </p>
    )
  }

  if (error) {
    return <p className="spatial-muted">{error}</p>
  }

  if (!result) {
    return (
      <p className="spatial-muted">
        Pilih persil untuk melihat analisis kedekatan objek toponimi.
      </p>
    )
  }

  return (
    <>
      <div className="spatial-facility-nearest">
        <span>Objek Toponimi Terdekat</span>

        <strong>{result.nearestFacility.name}</strong>

        <small>{result.nearestFacility.mainType}</small>

        <div>
          {formatNumber(result.nearestFacility.distanceMeters)} m
        </div>
      </div>

      <div className="spatial-landuse-summary">
        <div>
          <span>Total Titik</span>
          <strong>{result.totalFacilities}</strong>
        </div>

        <div>
          <span>Jenis Utama</span>
          <strong>{Object.keys(result.groupedResults).length}</strong>
        </div>
      </div>

      <div className="spatial-facility-list">
        <strong className="spatial-landuse-list-title">
          Daftar Objek Terdekat
        </strong>

        {result.results.slice(0, 15).map((item, index) => (
          <div
            className="spatial-facility-item"
            key={`${item.name}-${index}`}
          >
            <div className="spatial-facility-item-top">
              <span className="spatial-facility-number">
                {index + 1}
              </span>

              <div>
                <strong>{item.name}</strong>
                <small>{item.mainType}</small>
              </div>
            </div>

            <div className="spatial-facility-distance">
              <strong>
                {formatNumber(item.distanceMeters)} m
              </strong>

              <small>
                {formatNumber(item.distanceKm, 3)} km
              </small>
            </div>

            <div className="spatial-facility-detail">
              <span>Jenis: {item.type}</span>
              <span>Aktivitas: {item.activity}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="spatial-landuse-note">
        Jarak dihitung dari centroid persil menuju titik
        toponimi menggunakan metode jarak garis lurus.
        Daftar menampilkan maksimal 15 objek terdekat.
      </div>
    </>
  )
}

// ==========================================
// MAIN COMPONENT
// ==========================================

export default function AnalisisSpasial() {
  const [activeAnalysis, setActiveAnalysis] = useState('geometri')
  const [search, setSearch] = useState('')

  const [selectedFeature, setSelectedFeature] = useState(null)
  const [parcels, setParcels] = useState(null)
  const [parcelError, setParcelError] = useState('')
  const [geometryResult, setGeometryResult] = useState(null)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [roads, setRoads] = useState(null)
  const [roadLoading, setRoadLoading] = useState(false)
  const [roadError, setRoadError] = useState('')

  const [accessibilityResult, setAccessibilityResult] = useState(null)

  const [landuse, setLanduse] = useState(null)
  const [landuseLoading, setLanduseLoading] = useState(false)
  const [landuseError, setLanduseError] = useState('')
  const [landuseResult, setLanduseResult] = useState(null)

  const [toponimi, setToponimi] = useState(null)
  const [facilityLoading, setFacilityLoading] = useState(false)
  const [facilityError, setFacilityError] = useState('')
  const [facilityResult, setFacilityResult] = useState(null)

  const selectedMenu = useMemo(
    () => analysisMenus.find(item => item.id === activeAnalysis),
    [activeAnalysis]
  )


// ========================================
// MAP DISPLAY SETTINGS
// ========================================

const [basemap, setBasemap] = useState('osm')

const [showLayerPanel, setShowLayerPanel] = useState(false)

const [mapCoordinate, setMapCoordinate] = useState(null)

const [layerVisibility, setLayerVisibility] = useState({
  persil: true,
  roads: true,
  landuse: true,
  toponimi: true
})

const [layerOpacity, setLayerOpacity] = useState({
  persil: 1,
  roads: 1,
  landuse: 0.45,
  toponimi: 1
})

const toggleMapLayer = layer => {
  setLayerVisibility(previous => ({
    ...previous,
    [layer]: !previous[layer]
  }))
}

const changeLayerOpacity = (layer, value) => {
  setLayerOpacity(previous => ({
    ...previous,
    [layer]: Number(value)
  }))
}


  // ========================================
  // FETCH PARCEL DATA FROM LANDWISE API
  useEffect(() => {
    let isMounted = true
    const loadParcels = async () => {
      try {
        const data = await fetchParcelGeoJson()
        if (isMounted) {
          setParcels(data)
          setParcelError('')
        }
      } catch (err) {
        console.error('Pengambilan data persil:', err)
        if (isMounted) setParcelError(err.message || 'Data persil gagal dimuat.')
      }
    }
    loadParcels()
    return () => { isMounted = false }
  }, [])

  // ========================================
  // FETCH ROAD NETWORK
  // ========================================

  useEffect(() => {
    let isMounted = true

    const fetchRoads = async () => {
      setRoadLoading(true)
      setRoadError('')

      try {
        const data = await fetchPublicGeoJson(ROAD_URL, 'Gagal mengambil jaringan jalan')

        if (!isMounted) return

        setRoads(data)

        if (!getValidRoadSegments(data).length) {
          setRoadError(
            'Tidak ditemukan ruas jalan valid untuk dianalisis.'
          )
        }
      } catch (error) {
        console.error('Pengambilan data jalan:', error)

        if (isMounted) {
          setRoadError(
            error.message || 'Jaringan jalan gagal dimuat.'
          )
        }
      } finally {
        if (isMounted) setRoadLoading(false)
      }
    }

    fetchRoads()

    return () => {
      isMounted = false
    }
  }, [])

  // ========================================
  // FETCH LAND USE DATA
  // ========================================

  useEffect(() => {
    let isMounted = true

    const fetchLanduse = async () => {
      setLanduseLoading(true)
      setLanduseError('')

      try {
        const data = await fetchPublicGeoJson(LANDUSE_URL, 'Gagal mengambil penggunaan lahan')
        const validFeatures = getValidLanduseFeatures(data)

        if (!validFeatures.length) {
          throw new Error(
            'Tidak ditemukan poligon penggunaan lahan yang valid.'
          )
        }

        if (!isMounted) return

        setLanduse({
          type: 'FeatureCollection',
          features: validFeatures
        })
      } catch (error) {
        console.error('Pengambilan data penggunaan lahan:', error)

        if (isMounted) {
          setLanduseError(
            error.message ||
            'Data penggunaan lahan gagal dimuat.'
          )
        }
      } finally {
        if (isMounted) setLanduseLoading(false)
      }
    }

    fetchLanduse()

    return () => {
      isMounted = false
    }
  }, [])

  // ========================================
  // FETCH TOPONIMI DATA
  // ========================================

  useEffect(() => {
    let isMounted = true

    const fetchToponimi = async () => {
      setFacilityLoading(true)
      setFacilityError('')

      try {
        const data = await fetchPublicGeoJson(TOPONIMI_URL, 'Gagal mengambil toponimi')
        const validFeatures = getValidFacilityFeatures(data)

        if (!validFeatures.length) {
          throw new Error(
            'Tidak ditemukan titik toponimi yang valid.'
          )
        }

        if (!isMounted) return

        setToponimi({
          type: 'FeatureCollection',
          features: data.features
        })
      } catch (error) {
        console.error('Pengambilan data Toponimi:', error)

        if (isMounted) {
          setFacilityError(
            error.message || 'Data Toponimi gagal dimuat.'
          )
        }
      } finally {
        if (isMounted) setFacilityLoading(false)
      }
    }

    fetchToponimi()

    return () => {
      isMounted = false
    }
  }, [])

  // ========================================
  // HANDLE SELECTED PARCEL
  // ========================================

  const handleParcelSelected = feature => {
    const analysis = analyzeParcelGeometry(feature)

    if (!analysis) {
      setError('Geometri persil gagal dianalisis.')
      return
    }

    setSelectedFeature(feature)
    setGeometryResult(analysis)
    setError('')
    setAccessibilityResult(null)
    setLanduseResult(null)
  }

  // ========================================
  // AUTOMATIC ACCESSIBILITY ANALYSIS
  // ========================================

  useEffect(() => {
    if (!selectedFeature || !roads) {
      setAccessibilityResult(null)
      return
    }

    setAccessibilityResult(
      analyzeParcelAccessibility(selectedFeature, roads)
    )
  }, [selectedFeature, roads])

  // ========================================
  // AUTOMATIC LAND USE ANALYSIS
  // ========================================

  useEffect(() => {
    if (!selectedFeature || !landuse) {
      setLanduseResult(null)
      return
    }

    setLanduseResult(
      analyzeParcelLanduse(selectedFeature, landuse)
    )
  }, [selectedFeature, landuse])

  // ========================================
  // AUTOMATIC FACILITY ANALYSIS
  // ========================================

  useEffect(() => {
    if (!selectedFeature || !toponimi) {
      setFacilityResult(null)
      return
    }

    setFacilityResult(
      analyzeParcelFacilities(selectedFeature, toponimi)
    )
  }, [selectedFeature, toponimi])

  // ========================================
  // SEARCH PARCEL FROM LOADED GEOJSON DATA
  // ========================================

  const handleSearch = async () => {
    const keyword = search.trim()

    if (!keyword) {
      setError('Masukkan NOP terlebih dahulu.')
      return
    }

    setLoading(true)
    setError('')

    setSelectedFeature(null)
    setGeometryResult(null)
    setAccessibilityResult(null)
    setLanduseResult(null)
    setFacilityResult(null)

    try {
      if (!parcels?.features?.length) {
        throw new Error(parcelError || 'Data persil belum berhasil dimuat. Muat ulang halaman atau login kembali.')
      }
      const normalizedKeyword = keyword.toLowerCase()
      const feature = parcels.features.find(item => {
        const properties = item.properties || {}
        const nop = properties.nop ?? properties.NOP ?? ''
        return String(nop).trim().toLowerCase() === normalizedKeyword
      })
      if (!feature) throw new Error('Persil dengan NOP tersebut tidak ditemukan atau NOP tidak tersedia untuk akun ini.')
      if (!feature.geometry) throw new Error('Geometri persil tidak tersedia.')
      handleParcelSelected(feature)
    } catch (err) {
      console.error('Pencarian persil:', err)

      setError(
        err.message ||
        'Terjadi kesalahan saat mengambil data persil.'
      )
    } finally {
      setLoading(false)
    }
  }

  // ========================================
  // RESET
  // ========================================

  const handleReset = () => {
    setSearch('')
    setSelectedFeature(null)
    setGeometryResult(null)
    setAccessibilityResult(null)
    setLanduseResult(null)
    setFacilityResult(null)
    setError('')

    window.dispatchEvent(
      new Event('landwise-reset-map')
    )
  }

  // ========================================
  // TEMUAN & REKOMENDASI (fitur tambahan)
  // ========================================

  const { findings, counts } = useSpatialFindings({
    feature: selectedFeature,
    geometryResult,
    accessibilityResult,
    landuseResult,
    facilityResult
  })
  // ========================================
  // RENDER
  // ========================================

  return (
    <div className="spatial-page">

      {/* HEADER */}

      <div className="spatial-header">
        <div>
          <span className="spatial-eyebrow">
  LANDWISE / Analisis Spasial
</span>

          <h1>Analisis Spasial</h1>

          <p>
            Analisis karakteristik dan kondisi keruangan bidang tanah
            untuk mendukung pengambilan keputusan pertanahan.
          </p>
        </div>
      </div>

      {/* ANALYSIS MENU */}

      <div className="spatial-module-grid">
        {analysisMenus.map(item => (
          <button
            key={item.id}
            className={`spatial-module-card ${
              activeAnalysis === item.id ? 'active' : ''
            }`}
            onClick={() => setActiveAnalysis(item.id)}
          >
            <div className="spatial-module-top">
              <span className={`spatial-module-icon icon-${item.id}`}>
  {item.icon}
</span>

              {activeAnalysis === item.id && (
                <span className="spatial-selected-mark">
                  ✓
                </span>
              )}
            </div>

            <strong>{item.title}</strong>
            <p>{item.subtitle}</p>
          </button>
        ))}
      </div>

      {/* WORKSPACE */}

      <section className="spatial-workspace">

        <div className="spatial-workspace-heading">
          <div>
            <span className="spatial-section-label">
              ANALYSIS WORKSPACE
            </span>

            <h2>{selectedMenu?.title}</h2>
            <p>{selectedMenu?.subtitle}</p>
          </div>
        </div>

        {/* SEARCH */}

        <div className="spatial-search-area">
          <div className="spatial-search-input">
            <span>⌕</span>

            <input
              type="text"
              placeholder="Masukkan NOP bidang tanah..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') handleSearch()
              }}
            />
          </div>

          <button
            className="spatial-search-button"
            onClick={handleSearch}
            disabled={loading}
          >
            {loading ? 'Mencari...' : 'Cari Persil'}
          </button>

          <button
            className="spatial-reset-button"
            onClick={handleReset}
            disabled={loading}
          >
            Reset
          </button>
        </div>

        {/* ERROR */}

        {parcelError && !parcels && (
          <div className="spatial-error">
            <span>ⓘ</span>
            {parcelError}
          </div>
        )}

        {error && (
          <div className="spatial-error">
            <span>ⓘ</span>
            {error}
          </div>
        )}

        {activeAnalysis === 'aksesibilitas' && roadError && (
          <div className="spatial-error">
            <span>ⓘ</span>
            {roadError}
          </div>
        )}

        {activeAnalysis === 'penggunaan' && landuseError && (
          <div className="spatial-error">
            <span>ⓘ</span>
            {landuseError}
          </div>
        )}

        {activeAnalysis === 'fasilitas' && facilityError && (
          <div className="spatial-error">
            <span>ⓘ</span>
            {facilityError}
          </div>
        )}

        {/* MAP AND RESULTS */}

        <div className="spatial-analysis-layout">

          {/* MAP */}

          <div className="spatial-map-panel">

            <div className="spatial-panel-heading">
              <div>
                <strong>Visualisasi Spasial</strong>
                <p>Peta bidang tanah yang dianalisis</p>
              </div>

              <span className="spatial-map-label">
                MAP VIEW
              </span>
            </div>

            
<div className="spatial-map-container">

  <MapContainer
    center={INITIAL_CENTER}
    zoom={INITIAL_ZOOM}
    minZoom={4}
    maxZoom={18}
    scrollWheelZoom={true}
    zoomControl={false}
    style={{
      width: '100%',
      height: '100%'
    }}
  >

    <MapPaneSetup />
    <MapResetController />

    <MapBasemap basemap={basemap} />

    <MapCoordinateTracker
      onCoordinateChange={setMapCoordinate}
    />

    {/* LAND USE */}

    {activeAnalysis === 'penggunaan' &&
      layerVisibility.landuse &&
      landuse && (
        <LanduseMapLayer
          landuse={landuse}
          opacity={layerOpacity.landuse}
        />
      )}


    {/* PERSIL DARI FASTAPI */}
    {layerVisibility.persil && parcels && (
      <GeoJSON
        key={`landwise-parcels-${parcels.features.length}`}
        data={parcels}
        pane="parcelPane"
        interactive={true}
        style={feature => {
          const status = String(feature.properties?.status_hak ?? feature.properties?.Status_Hak ?? '').trim().toLowerCase()
          const colors = {
            'hak milik': '#198754',
            'hak pakai': '#E5A323',
            'hak pengelolaan': '#3478C8'
          }
          const color = colors[status] || '#999999'
          return {
            color,
            weight: 0.8,
            opacity: layerOpacity.persil,
            fillColor: color,
            fillOpacity: 0.28 * layerOpacity.persil
          }
        }}
        onEachFeature={(feature, layer) => {
          layer.on('click', () => handleParcelSelected(feature))
        }}
      />
    )}

    {/* ROAD NETWORK */}

    {activeAnalysis === 'aksesibilitas' &&
      layerVisibility.roads && (
        <RoadNetworkLayer
          roads={roads}
          opacity={layerOpacity.roads}
        />
      )}

    {/* TOPONYM */}

    {activeAnalysis === 'fasilitas' &&
      layerVisibility.toponimi && (
        <FacilityMapLayer
          toponimi={toponimi}
          result={facilityResult}
          opacity={layerOpacity.toponimi}
        />
      )}

    {/* SELECTED PARCEL */}

    {selectedFeature && (
      <>
        <GeoJSON
          key={
            selectedFeature.id ||
            JSON.stringify(selectedFeature.geometry)
          }
          data={selectedFeature}
          pane="analysisResultPane"
          interactive={false}
          style={{
            color: '#16834a',
            weight: 3,
            opacity: 1,
            fillColor: '#42b978',
            fillOpacity: 0.4
          }}
        />

        <FitParcelBounds feature={selectedFeature} />
      </>
    )}

    {/* ACCESSIBILITY CONNECTOR */}

    {activeAnalysis === 'aksesibilitas' && (
      <AccessibilityConnector
        result={accessibilityResult}
      />
    )}

  </MapContainer>

  {/* MAP TOOLBAR */}

  <div className="spatial-map-controls">

    <div className="spatial-basemap-control">
      <button
        className={basemap === 'osm' ? 'active' : ''}
        onClick={() => setBasemap('osm')}
        type="button"
      >
        <span>▦</span>
        OSM
      </button>

      <button
        className={basemap === 'satellite' ? 'active' : ''}
        onClick={() => setBasemap('satellite')}
        type="button"
      >
        <span>▧</span>
        Satellite
      </button>
    </div>

    <button
      type="button"
      className={`spatial-layer-toggle ${
        showLayerPanel ? 'active' : ''
      }`}
      onClick={() => setShowLayerPanel(!showLayerPanel)}
      title="Manajemen layer"
    >
      <span>☷</span>
      Layer
    </button>

  </div>

  {/* LAYER MANAGEMENT PANEL */}

  {showLayerPanel && (
    <div className="spatial-layer-panel">

      <div className="spatial-layer-panel-header">
        <div>
          <strong>Manajemen Layer</strong>
          <small>Atur tampilan data peta</small>
        </div>

        <button
          type="button"
          onClick={() => setShowLayerPanel(false)}
          aria-label="Tutup panel layer"
        >
          ×
        </button>
      </div>

      {[
        {
          id: 'persil',
          label: 'Bidang Tanah',
          available: true
        },
        {
          id: 'roads',
          label: 'Jaringan Jalan',
          available: activeAnalysis === 'aksesibilitas'
        },
        {
          id: 'landuse',
          label: 'Penggunaan Lahan',
          available: activeAnalysis === 'penggunaan'
        },
        {
          id: 'toponimi',
          label: 'Toponimi',
          available: activeAnalysis === 'fasilitas'
        }
      ].map(layer => (
        <div
          className="spatial-layer-setting"
          key={layer.id}
        >

          <label className="spatial-layer-name">
            <input
              type="checkbox"
              checked={layerVisibility[layer.id]}
              onChange={() => toggleMapLayer(layer.id)}
              disabled={!layer.available}
            />

            <span>{layer.label}</span>
          </label>

          <div className="spatial-layer-opacity">
            <label>
              Transparansi
              <strong>
                {Math.round(layerOpacity[layer.id] * 100)}%
              </strong>
            </label>

            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={layerOpacity[layer.id]}
              onChange={event =>
                changeLayerOpacity(
                  layer.id,
                  event.target.value
                )
              }
              disabled={
                !layer.available ||
                !layerVisibility[layer.id]
              }
            />
          </div>

        </div>
      ))}

      <p className="spatial-layer-panel-note">
        Layer yang tidak berkaitan dengan menu analisis aktif
        dinonaktifkan sementara.
      </p>

    </div>
  )}

  {/* COORDINATE INFORMATION */}

  <div className="spatial-coordinate-display">

    {mapCoordinate ? (
      <>
        <span>
          Lat: {mapCoordinate.latitude.toFixed(6)}
        </span>

        <span>
          Lon: {mapCoordinate.longitude.toFixed(6)}
        </span>
      </>
    ) : (
      <span>Arahkan kursor ke peta</span>
    )}

    <span className="spatial-coordinate-system">
      EPSG:4326
    </span>
  </div>

{/* STATUS HAK LEGEND */}
{activeAnalysis === 'geometri' && (
  <div className="spatial-map-legend spatial-status-legend">
    <strong>Status Hak</strong>

    <div className="spatial-legend-item">
      <span className="legend-color hak-milik"></span>
      Hak Milik
    </div>

    <div className="spatial-legend-item">
      <span className="legend-color hak-pakai"></span>
      Hak Pakai
    </div>

    <div className="spatial-legend-item">
      <span className="legend-color hak-pengelolaan"></span>
      Hak Pengelolaan
    </div>

    <div className="spatial-legend-item">
      <span className="legend-color hak-belum"></span>
      Belum Teridentifikasi
    </div>
  </div>
)}

  {/* ROAD LEGEND */}

  {activeAnalysis === 'aksesibilitas' && (
    <div className="spatial-map-legend">
      <strong>Legenda</strong>

      <div className="spatial-legend-item">
        <span className="spatial-legend-line road-local"></span>
        Jalan Lokal
      </div>

      <div className="spatial-legend-item">
        <span className="spatial-legend-line road-environment"></span>
        Jalan Lingkungan
      </div>

      <div className="spatial-legend-item">
        <span className="spatial-legend-line road-connector"></span>
        Jarak ke Jalan Terdekat
      </div>
    </div>
  )}

  {/* LAND USE LEGEND */}

  {activeAnalysis === 'penggunaan' && (
    <LanduseLegend />
  )}

  {/* TOPONYM LEGEND */}

  {activeAnalysis === 'fasilitas' && (
    <div className="spatial-map-legend spatial-toponym-legend">

      <strong>Legenda</strong>

      {[
        ['Kesehatan', '#e74c3c'],
        ['Pendidikan', '#3498db'],
        ['Perkantoran', '#8e44ad'],
        ['Perdagangan dan Jasa', '#f39c12'],
        ['Pariwisata dan Hiburan', '#1abc9c'],
        ['RTH dan Sejenis', '#27ae60'],
        ['Peternakan', '#795548'],
        ['Fasilitas Umum dan Sosial', '#34495e'],
        ['Kategori lainnya', '#64748b']
      ].map(([name, color]) => (
        <div className="spatial-legend-item" key={name}>
          <span
            className="spatial-toponym-dot"
            style={{ backgroundColor: color }}
          />
          {name}
        </div>
      ))}

      <div className="spatial-legend-item">
        <span className="spatial-legend-line toponym-connector"></span>
        Objek terdekat dari persil
      </div>

    </div>
  )}

</div>

            {/* ROAD STATUS */}

            {activeAnalysis === 'aksesibilitas' && (
              <p className="spatial-road-status">
                {roadLoading
                  ? 'Memuat jaringan jalan dari LANDWISE API...'
                  : roads
                    ? `${getValidRoadSegments(roads).length} ruas jalan valid tersedia untuk analisis.`
                    : 'Data jaringan jalan belum tersedia.'}
              </p>
            )}

            {/* LAND USE STATUS */}

            {activeAnalysis === 'penggunaan' && (
              <p className="spatial-road-status">
                {landuseLoading
                  ? 'Memuat data penggunaan lahan dari LANDWISE API...'
                  : landuse
                    ? `${landuse.features.length} poligon penggunaan lahan tersedia.`
                    : 'Data penggunaan lahan belum tersedia.'}
              </p>
            )}

            {/* TOPONYM STATUS */}

            {activeAnalysis === 'fasilitas' && (
              <p className="spatial-road-status">
                {facilityLoading
                  ? 'Memuat data Toponimi dari LANDWISE API...'
                  : toponimi
                    ? `${getValidFacilityFeatures(toponimi).length} titik toponimi berhasil dimuat dan ditampilkan.`
                    : 'Data Toponimi belum tersedia.'}
              </p>
            )}

          </div>

          {/* ANALYSIS RESULT */}

          <aside className="spatial-result-panel">

            <div className="spatial-panel-heading">
              <div>
                <strong>Hasil Analisis</strong>
                <p>Informasi bidang tanah terpilih</p>
              </div>
            </div>

            {!selectedFeature ? (

              <div className="spatial-empty-result">
                <div className="spatial-empty-icon">◈</div>

                <strong>Belum Ada Persil Dipilih</strong>

                <p>
                  Klik poligon persil pada peta atau cari NOP
                  untuk menampilkan hasil analisis.
                </p>

                {activeAnalysis === 'fasilitas' && (
                  <p style={{ marginTop: '10px' }}>
                    Titik toponimi sudah dapat dilihat pada peta.
                    Pilih persil untuk menghitung jarak ke objek terdekat.
                  </p>
                )}
              </div>

            ) : (

              <div className="spatial-result-content">

                <div className="spatial-result-success">
                  <span>✓</span>
                  Persil berhasil ditemukan
                </div>

                {/* GEOMETRY */}

                <div className="spatial-result-section">

                  <span className="spatial-section-label">
                    HASIL GEOMETRI
                  </span>

                  <div className="spatial-metric">
                    <span>Luas Geometris</span>
                    <strong>
                      {formatNumber(geometryResult?.area)} m²
                    </strong>
                    <small>
                      {formatNumber(
                        geometryResult?.areaHectares,
                        4
                      )} ha
                    </small>
                  </div>

                  <div className="spatial-metric">
                    <span>Keliling Persil</span>
                    <strong>
                      {formatNumber(
                        geometryResult?.perimeterMeters
                      )} m
                    </strong>
                  </div>

                  <div className="spatial-metric">
                    <span>Titik Pusat (Centroid)</span>
                    <strong>
                      {formatNumber(
                        geometryResult?.centroid?.latitude,
                        6
                      )}, {formatNumber(
                        geometryResult?.centroid?.longitude,
                        6
                      )}
                    </strong>
                  </div>

                </div>

                {/* ACCESSIBILITY */}

                {activeAnalysis === 'aksesibilitas' && (
                  <div className="spatial-result-section">

                    <span className="spatial-section-label">
                      HASIL ANALISIS AKSESIBILITAS
                    </span>

                    {roadLoading ? (
                      <p className="spatial-muted">
                        Sedang memuat jaringan jalan...
                      </p>
                    ) : accessibilityResult ? (
                      <>
                        <div className="spatial-metric spatial-accessibility-distance">
                          <span>Jarak ke Jalan Terdekat</span>
                          <strong>
                            {formatNumber(
                              accessibilityResult.distanceMeters
                            )} m
                          </strong>
                          <small>
                            {formatNumber(
                              accessibilityResult.distanceKm,
                              4
                            )} km
                          </small>
                        </div>

                        <div className="spatial-metric">
                          <span>Fungsi Jalan</span>
                          <strong>
                            {accessibilityResult.roadFunction}
                          </strong>
                        </div>

                        <div className="spatial-metric">
                          <span>Nama Jalan</span>
                          <strong>
                            {accessibilityResult.roadName}
                          </strong>
                        </div>

                        <div className="spatial-accessibility-note">
                          Jarak dihitung dari centroid persil
                          menuju titik terdekat pada geometri
                          jaringan jalan.
                        </div>
                      </>
                    ) : (
                      <p className="spatial-muted">
                        {roadError
                          ? 'Analisis tidak dapat dilakukan karena data jaringan jalan bermasalah.'
                          : 'Tidak ditemukan ruas jalan valid di sekitar persil.'}
                      </p>
                    )}

                  </div>
                )}

                {/* LAND USE */}

                {activeAnalysis === 'penggunaan' && (
                  <div className="spatial-result-section">

                    <span className="spatial-section-label">
                      HASIL ANALISIS PENGGUNAAN LAHAN
                    </span>

                    <LanduseResult
                      result={landuseResult}
                      loading={landuseLoading}
                      error={landuseError}
                    />

                  </div>
                )}

                {/* FACILITY PROXIMITY */}

                {activeAnalysis === 'fasilitas' && (
                  <div className="spatial-result-section">

                    <span className="spatial-section-label">
                      HASIL ANALISIS KEDEKATAN FASILITAS
                    </span>

                    <FacilityResult
                      result={facilityResult}
                      loading={facilityLoading}
                      error={facilityError}
                    />

                  </div>
                )}

                {/* PARCEL ATTRIBUTES */}

                <div className="spatial-result-section">

                  <span className="spatial-section-label">
                    ATRIBUT BIDANG TANAH
                  </span>

                  <ParcelAttributes
                    properties={selectedFeature.properties}
                  />

                </div>

              </div>

            )}

          </aside>

        </div>

        {/* TEMUAN & REKOMENDASI (lebar penuh, di bawah peta dan hasil analisis) */}
        <div className="si-full-row">
          <FindingsPanel
            feature={selectedFeature}
            geometryResult={geometryResult}
            accessibilityResult={accessibilityResult}
            landuseResult={landuseResult}
            facilityResult={facilityResult}
            findings={findings}
            counts={counts}
            basemap={basemap}
          />
        </div>

        {/* INFORMATION */}

        <div className="spatial-info-note">
          <span>ⓘ</span>

          <p>
            Luas dan keliling dihitung dari geometri persil
            yang diperoleh melalui LANDWISE API. Hasil perhitungan
            geometris dapat berbeda dari luas yang tercatat
            pada dokumen pertanahan.

            {activeAnalysis === 'aksesibilitas' &&
              ' Jarak aksesibilitas merupakan jarak garis lurus dari centroid persil ke ruas jalan terdekat, bukan jarak tempuh melalui jaringan jalan.'}

            {activeAnalysis === 'penggunaan' &&
              ' Analisis penggunaan lahan menggunakan metode intersection antara geometri persil dan poligon penggunaan lahan berdasarkan atribut Keterangan. Persentase menunjukkan proporsi luas hasil irisan terhadap luas geometris persil.'}

            {activeAnalysis === 'fasilitas' &&
              ' Analisis kedekatan fasilitas menghitung jarak garis lurus dari centroid persil menuju objek toponimi. Data toponimi dapat mencakup berbagai jenis objek, sehingga tidak seluruhnya merupakan fasilitas umum. Hasil diurutkan berdasarkan jarak terdekat.'}
          </p>
        </div>

      </section>
    </div>
  )
}

