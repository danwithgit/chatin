export type TicketTheme = 'dark' | 'light'

export interface KeepsakeTicketParams {
  selfCountry: string | null
  peerCountry: string | null
  durationSec: number
  messageCount: number
  memorableLine?: string
  theme: TicketTheme
  siteHost: string
  endedAtMs?: number
}

function formatDuration(sec: number): string {
  const safe = Math.max(1, Math.floor(sec))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  if (m === 0) return `${s}s`
  return `${m}m ${String(s).padStart(2, '0')}s`
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const chars = Array.from(text.trim())
  const lines: string[] = []
  let current = ''

  for (const ch of chars) {
    const test = current + ch
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current)
      current = ch
      if (lines.length === maxLines - 1) break
    } else {
      current = test
    }
  }
  if (current) {
    lines.push(current)
  }
  return lines.slice(0, maxLines)
}

export function renderKeepsakeTicketPng(params: KeepsakeTicketParams): string {
  const width = 1280
  const height = 620
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  const isDark = params.theme === 'dark'
  const p = isDark
    ? {
        outerBg: '#09090b',
        ticketBg: '#13131a',
        stubBg: '#181822',
        border: '#27272a',
        accent: '#818cf8',
        text: '#fafafa',
        muted: '#a1a1aa',
        dash: '#3f3f46',
      }
    : {
        outerBg: '#f4f4f5',
        ticketBg: '#ffffff',
        stubBg: '#f8fafc',
        border: '#e4e4e7',
        accent: '#4f46e5',
        text: '#18181b',
        muted: '#71717a',
        dash: '#d4d4d8',
      }

  ctx.fillStyle = p.outerBg
  ctx.fillRect(0, 0, width, height)

  const pad = 44
  const tx = pad
  const ty = pad
  const tw = width - pad * 2
  const th = height - pad * 2
  const stubX = tx + Math.floor(tw * 0.72)

  // Main ticket body
  ctx.save()
  roundedRect(ctx, tx, ty, tw, th, 28)
  ctx.fillStyle = p.ticketBg
  ctx.fill()
  ctx.clip()

  // Right stub tinted background
  ctx.fillStyle = p.stubBg
  ctx.fillRect(stubX, ty, tw - (stubX - tx), th)

  // Top accent bar
  ctx.fillStyle = p.accent
  ctx.fillRect(tx, ty, tw, 10)
  ctx.restore()

  // Ticket outline
  roundedRect(ctx, tx, ty, tw, th, 28)
  ctx.strokeStyle = p.border
  ctx.lineWidth = 2
  ctx.stroke()

  // Perforated vertical divider + circular notches
  ctx.save()
  ctx.setLineDash([8, 8])
  ctx.strokeStyle = p.dash
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(stubX, ty + 28)
  ctx.lineTo(stubX, ty + th - 28)
  ctx.stroke()
  ctx.restore()

  for (const ny of [ty, ty + th]) {
    ctx.beginPath()
    ctx.arc(stubX, ny, 16, 0, Math.PI * 2)
    ctx.fillStyle = p.outerBg
    ctx.fill()
    ctx.strokeStyle = p.border
    ctx.lineWidth = 2
    ctx.stroke()
  }

  // Left section content
  const lx = tx + 52
  ctx.fillStyle = p.accent
  ctx.font = '700 16px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText('ENCOUNTER KEEPSAKE · BOARDING PASS', lx, ty + 62)

  const fromCode = params.selfCountry && params.selfCountry !== 'XX' ? params.selfCountry : 'YOU'
  const toCode = params.peerCountry && params.peerCountry !== 'XX' ? params.peerCountry : 'ANY'

  ctx.fillStyle = p.text
  ctx.font = '800 76px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(fromCode, lx, ty + 158)

  ctx.fillStyle = p.muted
  ctx.font = '500 40px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('── ✦ ──', lx + 205, ty + 146)

  ctx.fillStyle = p.text
  ctx.font = '800 76px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(toCode, lx + 385, ty + 158)

  ctx.fillStyle = p.muted
  ctx.font = '500 16px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('ORIGIN', lx, ty + 188)
  ctx.fillText('STRANGER', lx + 385, ty + 188)

  // Memorable line box
  const quote = params.memorableLine?.trim()
  if (quote) {
    ctx.fillStyle = p.text
    ctx.font = 'italic 24px Georgia, serif'
    const lines = wrapLines(ctx, `“${quote}”`, stubX - lx - 48, 3)
    lines.forEach((line, idx) => {
      ctx.fillText(line, lx, ty + 270 + idx * 36)
    })
  } else {
    ctx.fillStyle = p.muted
    ctx.font = 'italic 22px Georgia, serif'
    ctx.fillText('“Two strangers. One quiet conversation.”', lx, ty + 286)
  }

  // Footer metadata on left
  const dateStr = new Date(params.endedAtMs ?? Date.now()).toISOString().slice(0, 10)
  ctx.fillStyle = p.muted
  ctx.font = '600 14px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('DATE', lx, ty + th - 76)
  ctx.fillText('DURATION', lx + 210, ty + th - 76)
  ctx.fillText('MESSAGES', lx + 400, ty + th - 76)

  ctx.fillStyle = p.text
  ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(dateStr, lx, ty + th - 44)
  ctx.fillText(formatDuration(params.durationSec), lx + 210, ty + th - 44)
  ctx.fillText(String(params.messageCount), lx + 400, ty + th - 44)

  // Right stub section
  const rx = stubX + 36
  ctx.fillStyle = p.accent
  ctx.font = '700 15px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('CHATIN PASS', rx, ty + 62)

  ctx.fillStyle = p.text
  ctx.font = '800 38px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(`${fromCode} → ${toCode}`, rx, ty + 128)

  ctx.fillStyle = p.muted
  ctx.font = '500 14px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('LOCAL ONLY · ZERO LOGS', rx, ty + 162)

  // Minimal decorative barcode
  const barY = ty + th - 150
  ctx.fillStyle = p.text
  let bx = rx
  const seed = `${fromCode}${toCode}${params.messageCount}${params.durationSec}`
  for (let i = 0; i < 34; i++) {
    const w = ((seed.charCodeAt(i % seed.length) + i * 7) % 3) * 2 + 2
    if (i % 2 === 0) {
      ctx.fillRect(bx, barY, w, 64)
    }
    bx += w + 3
    if (bx > tx + tw - 40) break
  }

  ctx.fillStyle = p.muted
  ctx.font = '500 15px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText(params.siteHost, rx, ty + th - 44)

  return canvas.toDataURL('image/png')
}

function roundedRect(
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
