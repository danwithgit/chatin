import QRCode from 'qrcode'
import type { MissedPostPublic } from '@chatin/protocol'

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const chars = Array.from(text.trim())
  const lines: string[] = []
  let current = ''
  for (const ch of chars) {
    if (ch === '\n') {
      lines.push(current)
      current = ''
      if (lines.length >= maxLines) break
      continue
    }
    const next = current + ch
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current)
      current = ch
      if (lines.length >= maxLines) break
    } else {
      current = next
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current)
  }
  return lines.slice(0, maxLines)
}

/**
 * Renders a shareable 1080x1350 Help-Find Poster PNG strictly in the browser.
 * Only embeds the public ?post=<id> URL — NEVER exposes the author's private key.
 */
export function renderMissedPosterPng(
  post: MissedPostPublic,
  shareUrl: string,
): string {
  const width = 1080
  const height = 1350
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  // Background
  ctx.fillStyle = '#09090b'
  ctx.fillRect(0, 0, width, height)

  // Card
  ctx.fillStyle = '#121218'
  ctx.strokeStyle = '#27272a'
  ctx.lineWidth = 3
  roundRect(ctx, 56, 56, width - 112, height - 112, 36)
  ctx.fill()
  ctx.stroke()

  // Accent header strip
  ctx.fillStyle = '#6366f1'
  ctx.fillRect(108, 124, 96, 8)

  ctx.fillStyle = '#818cf8'
  ctx.font = '700 22px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText('MISSED CONNECTION · HELP FIND', 108, 180)

  const route =
    post.countryFrom || post.countryTo
      ? `${post.countryFrom ?? 'ANY'}  →  ${post.countryTo ?? 'ANY'}`
      : 'SOMEWHERE ON EARTH'
  ctx.fillStyle = '#a1a1aa'
  ctx.font = '600 24px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(route, 108, 232)

  // Title
  ctx.fillStyle = '#fafafa'
  ctx.font = '700 50px ui-sans-serif, system-ui, -apple-system, sans-serif'
  const titleLines = wrapText(ctx, post.title, width - 216, 3)
  let y = 320
  for (const line of titleLines) {
    ctx.fillText(line, 108, y)
    y += 64
  }

  // Body content
  y += 28
  ctx.fillStyle = '#d4d4d8'
  ctx.font = '400 32px Georgia, serif'
  const bodyLines = wrapText(ctx, `“${post.content}”`, width - 216, 9)
  for (const line of bodyLines) {
    ctx.fillText(line, 108, y)
    y += 48
  }

  // Footer divider
  const footerY = height - 320
  ctx.strokeStyle = '#27272a'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(108, footerY)
  ctx.lineTo(width - 108, footerY)
  ctx.stroke()

  // Left footer CTA
  ctx.fillStyle = '#fafafa'
  ctx.font = '700 32px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText('Was this you?', 108, footerY + 74)

  ctx.fillStyle = '#a1a1aa'
  ctx.font = '400 24px ui-sans-serif, system-ui, -apple-system, sans-serif'
  ctx.fillText('Scan to leave a free private reply.', 108, footerY + 118)
  ctx.fillText('Only the author can read replies.', 108, footerY + 154)

  ctx.fillStyle = '#71717a'
  ctx.font = '600 20px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText('ChatIn · Anonymous 1-on-1 Chat', 108, footerY + 218)

  // Right scannable QR code
  const qr = QRCode.create(shareUrl, { errorCorrectionLevel: 'M' })
  const qrSize = 196
  const qrX = width - 108 - qrSize
  const qrY = footerY + 34
  const count = qr.modules.size
  const cell = qrSize / (count + 4)

  ctx.fillStyle = '#ffffff'
  roundRect(ctx, qrX - 10, qrY - 10, qrSize + 20, qrSize + 20, 16)
  ctx.fill()

  ctx.fillStyle = '#09090b'
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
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

  return canvas.toDataURL('image/png')
}

function roundRect(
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
