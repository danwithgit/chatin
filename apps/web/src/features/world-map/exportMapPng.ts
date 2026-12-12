import QRCode from 'qrcode'
import { SMALL_REGION_MARKERS } from './countries'
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  getProjectedWorldCountries,
  projectLonLat,
} from './projection'
import { summarizeWorldMap, type WorldMapStoreData } from './storage'

export type CardTheme = 'dark' | 'light'

export async function renderWorldMapCardPng(
  data: WorldMapStoreData,
  theme: CardTheme,
  siteUrl: string,
): Promise<string> {
  const width = 1600
  const height = 980
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  const isDark = theme === 'dark'
  const palette = isDark
    ? {
        bg: '#09090b',
        card: '#111116',
        border: '#27272a',
        title: '#fafafa',
        muted: '#a1a1aa',
        land: '#27272a',
        landStroke: '#18181b',
        lit: '#6366f1',
        litGlow: 'rgba(129, 140, 248, 0.55)',
        qrFg: '#fafafa',
        qrBg: '#18181b',
      }
    : {
        bg: '#f4f4f5',
        card: '#ffffff',
        border: '#e4e4e7',
        title: '#18181b',
        muted: '#71717a',
        land: '#e4e4e7',
        landStroke: '#ffffff',
        lit: '#4f46e5',
        litGlow: 'rgba(79, 70, 229, 0.35)',
        qrFg: '#18181b',
        qrBg: '#f4f4f5',
      }

  // Background + rounded card frame
  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = palette.card
  ctx.strokeStyle = palette.border
  ctx.lineWidth = 2
  drawRoundedRect(ctx, 36, 36, width - 72, height - 72, 32)
  ctx.fill()
  ctx.stroke()

  // Header
  const { placesLit, totalChats } = summarizeWorldMap(data)
  ctx.fillStyle = palette.muted
  ctx.font = '600 18px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText('STRANGERS WORLD MAP', 84, 108)

  ctx.fillStyle = palette.title
  ctx.font = '700 40px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText("Strangers I've Met Around the World", 84, 158)

  // Stat summary on top right
  ctx.textAlign = 'right'
  ctx.fillStyle = palette.lit
  ctx.font = '700 42px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText(String(placesLit), width - 250, 146)
  ctx.fillText(String(totalChats), width - 84, 146)

  ctx.fillStyle = palette.muted
  ctx.font = '500 18px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText('Places lit', width - 250, 174)
  ctx.fillText('Chats', width - 84, 174)
  ctx.textAlign = 'left'

  // Draw projected world map
  const mapOffsetX = 96
  const mapOffsetY = 210
  const mapScale = (width - 192) / MAP_WIDTH

  ctx.save()
  ctx.translate(mapOffsetX, mapOffsetY)
  ctx.scale(mapScale, mapScale)

  const countries = getProjectedWorldCountries()
  for (const country of countries) {
    const isLit = Boolean(country.alpha2 && data.countries[country.alpha2])
    ctx.beginPath()
    for (const ring of country.rings) {
      if (ring.length < 2) continue
      for (let i = 0; i < ring.length; i++) {
        const [x, y] = ring[i]!
        const prev = ring[i - 1]
        const jump = prev ? Math.abs(x - prev[0]) > MAP_WIDTH * 0.45 : false
        if (i === 0 || jump) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
    }
    ctx.fillStyle = isLit ? palette.lit : palette.land
    ctx.fill()
    ctx.strokeStyle = palette.landStroke
    ctx.lineWidth = 0.7
    ctx.stroke()
  }

  // Glowing markers for small territories
  for (const [code, marker] of Object.entries(SMALL_REGION_MARKERS)) {
    if (!data.countries[code]) continue
    const [mx, my] = projectLonLat(marker.lon, marker.lat)
    ctx.beginPath()
    ctx.arc(mx, my, 9, 0, Math.PI * 2)
    ctx.fillStyle = palette.litGlow
    ctx.fill()
    ctx.beginPath()
    ctx.arc(mx, my, 4.5, 0, Math.PI * 2)
    ctx.fillStyle = palette.lit
    ctx.fill()
  }

  ctx.restore()

  // Bottom footer divider
  const footerTop = mapOffsetY + MAP_HEIGHT * mapScale + 26
  ctx.strokeStyle = palette.border
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(84, footerTop)
  ctx.lineTo(width - 84, footerTop)
  ctx.stroke()

  // Bottom-left branding
  ctx.fillStyle = palette.title
  ctx.font = '700 28px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText('ChatIn', 84, footerTop + 54)

  ctx.fillStyle = palette.muted
  ctx.font = '400 18px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText(
    `${siteUrl.replace(/^https?:\/\//, '')} · Anonymous 1-on-1 text chat · No sign-up`,
    84,
    footerTop + 86,
  )

  // Bottom-right scannable QR code
  const qr = QRCode.create(siteUrl, { errorCorrectionLevel: 'M' })
  const qrSize = 104
  const qrX = width - 84 - qrSize
  const qrY = footerTop + 14
  const moduleCount = qr.modules.size
  const cell = qrSize / (moduleCount + 4)

  ctx.fillStyle = palette.qrBg
  drawRoundedRect(ctx, qrX - 6, qrY - 6, qrSize + 12, qrSize + 12, 12)
  ctx.fill()

  ctx.fillStyle = palette.qrFg
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (qr.modules.get(row, col)) {
        ctx.fillRect(
          qrX + (col + 2) * cell,
          qrY + (row + 2) * cell,
          Math.ceil(cell),
          Math.ceil(cell),
        )
      }
    }
  }

  ctx.textAlign = 'right'
  ctx.fillStyle = palette.muted
  ctx.font = '500 15px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText('Scan to say hello', qrX - 18, qrY + 62)

  return canvas.toDataURL('image/png')
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}
