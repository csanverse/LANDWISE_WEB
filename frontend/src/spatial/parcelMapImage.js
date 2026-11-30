// ==========================================
// PEMBUAT GAMBAR PETA PERSIL UNTUK LAPORAN
// ------------------------------------------
// File baru. Logikanya mengikuti renderParcelMapImage di PetaPersil.jsx
// (basemap tile + overlay WMS persil + bidang terpilih + skala + utara),
// disalin ke sini agar PetaPersil.jsx tidak perlu diubah/di-export.
// ==========================================

import L from 'leaflet'
import * as turf from '@turf/turf'

const WMS_URL = '/geoserver/wms'
const PERSIL_LAYER = 'landwise:v_persil_publik'

const BASEMAP_TILES = {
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

/**
 * @param {object} geometry GeoJSON Polygon/MultiPolygon (EPSG:4326)
 * @param {'osm'|'satellite'} basemap
 * @returns {Promise<{dataUrl:string, ratio:number, hasBasemap:boolean}|null>}
 */
export async function renderParcelMapImage(geometry, basemap = 'osm') {
  const rings = getPolygonRings(geometry)

  if (
    !rings.length ||
    !Array.isArray(rings[0]?.[0]) ||
    Math.abs(rings[0][0][0]) > 180 ||
    Math.abs(rings[0][0][1]) > 90
  ) {
    return null
  }

  const WIDTH = 1100
  const HEIGHT = 700

  const [minLng, minLat, maxLng, maxLat] = turf.bbox({
    type: 'Feature',
    properties: {},
    geometry
  })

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

  ctx.fillStyle = '#eaf1e9'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  // Tile basemap
  const tileSource = BASEMAP_TILES[basemap] || BASEMAP_TILES.osm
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

  // Overlay persil sekitar (WMS GeoServer)
  try {
    const topLeft = worldPixelToLngLat(left, top, zoom)
    const bottomRight = worldPixelToLngLat(left + WIDTH, top + HEIGHT, zoom)

    const p1 = L.CRS.EPSG3857.project(
      L.latLng(bottomRight.lat, topLeft.lng)
    )
    const p2 = L.CRS.EPSG3857.project(
      L.latLng(topLeft.lat, bottomRight.lng)
    )

    const params = new URLSearchParams({
      SERVICE: 'WMS',
      VERSION: '1.1.1',
      REQUEST: 'GetMap',
      LAYERS: PERSIL_LAYER,
      STYLES: '',
      FORMAT: 'image/png',
      TRANSPARENT: 'true',
      SRS: 'EPSG:3857',
      BBOX: [p1.x, p1.y, p2.x, p2.y].join(','),
      WIDTH: String(WIDTH),
      HEIGHT: String(HEIGHT)
    })

    const overlay = await loadImage(`${WMS_URL}?${params.toString()}`, {
      timeout: 9000
    })

    if (overlay) {
      ctx.globalAlpha = 0.85
      ctx.drawImage(overlay, 0, 0, WIDTH, HEIGHT)
      ctx.globalAlpha = 1
    }
  } catch (error) {
    console.error('Overlay persil laporan:', error)
  }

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
    scaleMeters >= 1000 ? `${scaleMeters / 1000} km` : `${scaleMeters} m`,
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
  ctx.fillRect(
    WIDTH - attributionWidth - 24,
    HEIGHT - 28,
    attributionWidth + 24,
    28
  )

  ctx.fillStyle = '#4b5563'
  ctx.fillText(
    tileSource.attribution,
    WIDTH - attributionWidth - 12,
    HEIGHT - 9
  )

  try {
    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.9),
      ratio: HEIGHT / WIDTH,
      hasBasemap: tiles.some(tile => tile.image)
    }
  } catch (error) {
    // Canvas "tainted" bila tile tanpa CORS
    console.error('Ekspor peta laporan:', error)
    return null
  }
}
