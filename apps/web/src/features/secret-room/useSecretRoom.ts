import { useCallback, useEffect, useRef, useState } from 'react'
import { SecretServerEventSchema } from '@chatin/protocol'
import { recordCountryEncounter } from '~/features/world-map/storage'

export type SecretPhase =
  | 'connecting'
  | 'host_waiting'
  | 'guest_queued'
  | 'chatting'
  | 'ended'
  | 'closed'
  | 'error'

export interface SecretBubble {
  id: string
  sender: 'self' | 'peer'
  text: string
  ts: number
}

function getWsOrigin(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}`
}

export function getStoredHostToken(code: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage.getItem(`chatin_secret_host_${code}`)
  } catch {
    return null
  }
}

export function storeHostToken(code: string, token: string): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(`chatin_secret_host_${code}`, token)
  } catch {
    // ignore
  }
}

export function useSecretRoom(code: string) {
  const [role, setRole] = useState<'host' | 'guest'>('guest')
  const [phase, setPhase] = useState<SecretPhase>('connecting')
  const [bubbles, setBubbles] = useState<SecretBubble[]>([])
  const [queueLength, setQueueLength] = useState(0)
  const [queuePosition, setQueuePosition] = useState<number | null>(null)
  const [peerCountry, setPeerCountry] = useState<string | null>(null)
  const [peerTyping, setPeerTyping] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const wsRef = useRef<WebSocket | null>(null)
  const lastTypingRef = useRef<number>(0)
  const typingTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let disposed = false

    async function connect() {
      const hostToken = getStoredHostToken(code)
      const isHost = Boolean(hostToken)
      setRole(isHost ? 'host' : 'guest')
      setPhase('connecting')
      setNotice(null)

      try {
        await fetch('/api/session', { credentials: 'same-origin' })
      } catch {
        // ignore transient bootstrap failure
      }
      if (disposed) return

      const query = hostToken ? `?hostToken=${encodeURIComponent(hostToken)}` : ''
      const ws = new WebSocket(
        `${getWsOrigin()}/ws/secret/${encodeURIComponent(code)}${query}`,
      )
      wsRef.current = ws

      ws.onmessage = (evt) => {
        let json: unknown
        try {
          json = JSON.parse(String(evt.data))
        } catch {
          return
        }
        const parsed = SecretServerEventSchema.safeParse(json)
        if (!parsed.success) return
        const event = parsed.data

        switch (event.type) {
          case 'host_ready':
            setRole('host')
            setQueueLength(event.queueLength)
            if (!event.activeGuest) {
              setPhase('host_waiting')
            }
            break
          case 'guest_queued':
            setRole('guest')
            setPhase('guest_queued')
            setQueuePosition(event.position)
            setQueueLength(event.queueLength)
            break
          case 'chat_started':
            setRole(event.role)
            setBubbles([])
            setPeerTyping(false)
            setNotice(null)
            setQueuePosition(null)
            setQueueLength(event.queueLength)
            setPeerCountry(event.peerCountry ?? null)
            if (event.peerCountry) {
              recordCountryEncounter(event.peerCountry)
            }
            setPhase('chatting')
            break
          case 'queue_updated':
            setQueueLength(event.queueLength)
            if (event.position !== undefined) {
              setQueuePosition(event.position)
            }
            break
          case 'msg':
            setPeerTyping(false)
            setBubbles((prev) => [
              ...prev,
              {
                id: event.id,
                sender: event.sender,
                text: event.text,
                ts: event.ts,
              },
            ])
            break
          case 'peer_typing':
            setPeerTyping(event.isTyping)
            break
          case 'chat_ended':
            setPeerTyping(false)
            setQueueLength(event.queueLength)
            if (isHost) {
              setPhase('host_waiting')
              setPeerCountry(null)
              setNotice('Current guest conversation ended. Waiting for the next visitor.')
            } else {
              setPhase('ended')
              setNotice('Conversation ended.')
            }
            break
          case 'room_closed':
            setPeerTyping(false)
            setPhase('closed')
            setNotice(event.reason)
            break
          case 'error':
            setNotice(event.message)
            break
        }
      }

      ws.onerror = () => {
        setPhase((prev) => (prev === 'connecting' ? 'error' : prev))
        setNotice('Could not connect to secret room (it may be closed or invalid).')
      }

      ws.onclose = () => {
        setPhase((prev) =>
          prev === 'connecting'
            ? 'error'
            : prev === 'chatting' || prev === 'guest_queued'
              ? 'closed'
              : prev,
        )
      }
    }

    void connect()

    return () => {
      disposed = true
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current)
      if (wsRef.current) {
        wsRef.current.onclose = null
        wsRef.current.onerror = null
        wsRef.current.close()
        wsRef.current = null
      }
    }
  }, [code])

  const sendMessage = useCallback((text: string) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    const trimmed = text.trim()
    if (!trimmed) return false
    setNotice(null)
    ws.send(
      JSON.stringify({
        type: 'send_msg',
        text: trimmed,
        clientMsgId: crypto.randomUUID(),
      }),
    )
    return true
  }, [])

  const notifyTyping = useCallback((isTyping: boolean) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    const now = Date.now()
    if (!isTyping) {
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current)
      ws.send(JSON.stringify({ type: 'typing', isTyping: false }))
      return
    }
    if (now - lastTypingRef.current >= 1500) {
      lastTypingRef.current = now
      ws.send(JSON.stringify({ type: 'typing', isTyping: true }))
    }
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current)
    typingTimerRef.current = window.setTimeout(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'typing', isTyping: false }))
      }
    }, 2500)
  }, [])

  const nextGuest = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'next_guest' }))
    }
  }, [])

  const closeRoom = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'close_room' }))
    }
  }, [])

  const leaveRoom = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'leave' }))
      wsRef.current.close()
    }
    setPhase('ended')
  }, [])

  return {
    role,
    phase,
    bubbles,
    queueLength,
    queuePosition,
    peerCountry,
    peerTyping,
    notice,
    sendMessage,
    notifyTyping,
    nextGuest,
    closeRoom,
    leaveRoom,
  }
}
