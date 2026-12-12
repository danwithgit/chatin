import { useCallback, useEffect, useRef, useState } from 'react'
import {
  MatchServerEventSchema,
  RoomServerEventSchema,
  type ActivePassSummary,
  type PublicFeatureFlags,
  type ReportReason,
} from '@chatin/protocol'
import { recordCountryEncounter } from '~/features/world-map/storage'
import { messages, type Locale } from '~/lib/i18n'
import type { ChatPreferences } from './preferences'

export type ChatPhase =
  | 'idle'
  | 'matching'
  | 'connecting_room'
  | 'chatting'
  | 'ended'

export interface ChatBubble {
  id: string
  sender: 'self' | 'peer' | 'system'
  text: string
  ts: number
}

function getWsOrigin(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}`
}

const TYPING_THROTTLE_MS = 1500

const DEFAULT_FLAGS: PublicFeatureFlags = {
  enableBilling: false,
  worldMap: true,
  keepsake: true,
  secretRoom: true,
  strangerWall: true,
  autoTranslate: true,
  missedConnections: true,
}

export function useAnonymousChat(locale: Locale, prefs: ChatPreferences) {
  const [phase, setPhase] = useState<ChatPhase>('idle')
  const [bubbles, setBubbles] = useState<ChatBubble[]>([])
  const [peerTyping, setPeerTyping] = useState(false)
  const [peerCountry, setPeerCountry] = useState<string | null>(null)
  const [selfCountry, setSelfCountry] = useState<string | null>(null)
  const [regionRevealed, setRegionRevealed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [cooldownSec, setCooldownSec] = useState(0)
  const [durationSec, setDurationSec] = useState(0)
  const [features, setFeatures] = useState<PublicFeatureFlags>(DEFAULT_FLAGS)
  const [activePasses, setActivePasses] = useState<ActivePassSummary[]>([])

  const matchWsRef = useRef<WebSocket | null>(null)
  const roomWsRef = useRef<WebSocket | null>(null)
  const typingTimerRef = useRef<number | null>(null)
  const lastTypingSentAtRef = useRef<number>(0)
  const isTypingActiveRef = useRef<boolean>(false)
  const chatStartedAtRef = useRef<number | null>(null)
  const mapRecordedRef = useRef<boolean>(false)
  const localeRef = useRef<Locale>(locale)
  const prefsRef = useRef<ChatPreferences>(prefs)
  localeRef.current = locale
  prefsRef.current = prefs

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch('/api/session', { credentials: 'same-origin' })
      if (!res.ok) return
      const data = (await res.json()) as {
        country?: string
        features?: PublicFeatureFlags
        activePasses?: ActivePassSummary[]
      }
      if (data.country && data.country !== 'XX') setSelfCountry(data.country)
      if (data.features) setFeatures(data.features)
      if (Array.isArray(data.activePasses)) setActivePasses(data.activePasses)
    } catch {
      // ignore transient network errors
    }
  }, [])

  useEffect(() => {
    void refreshSession()
    // Confirm Stripe pass checkout return if ?pass_session= is present
    const params = new URLSearchParams(window.location.search)
    const passSession = params.get('pass_session')
    if (passSession) {
      fetch(`/api/passes/confirm?session_id=${encodeURIComponent(passSession)}`, {
        credentials: 'same-origin',
      })
        .then((r) =>
          r.ok ? (r.json() as Promise<{ recoveryCode?: string | null }>) : null,
        )
        .then((data) => {
          if (data?.recoveryCode) {
            setNotice(`24h Pass active! Recovery code: ${data.recoveryCode}`)
          }
          void refreshSession()
        })
        .catch(() => {})
    }
  }, [refreshSession])

  const closeSockets = useCallback(() => {
    if (typingTimerRef.current) {
      window.clearTimeout(typingTimerRef.current)
      typingTimerRef.current = null
    }
    isTypingActiveRef.current = false
    lastTypingSentAtRef.current = 0

    if (matchWsRef.current) {
      matchWsRef.current.onclose = null
      matchWsRef.current.onerror = null
      matchWsRef.current.close()
      matchWsRef.current = null
    }
    if (roomWsRef.current) {
      roomWsRef.current.onclose = null
      roomWsRef.current.onerror = null
      roomWsRef.current.close()
      roomWsRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      closeSockets()
    }
  }, [closeSockets])

  useEffect(() => {
    if (cooldownSec <= 0) return
    const id = window.setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(id)
  }, [cooldownSec])

  const connectRoom = useCallback((roomId: string, roomToken: string) => {
    setPhase('connecting_room')
    setBubbles([])
    setPeerTyping(false)
    setPeerCountry(null)
    setRegionRevealed(false)
    setNotice(null)
    setDurationSec(0)
    chatStartedAtRef.current = null
    mapRecordedRef.current = false

    const ws = new WebSocket(
      `${getWsOrigin()}/ws/room/${encodeURIComponent(roomId)}?token=${encodeURIComponent(roomToken)}`,
    )
    roomWsRef.current = ws

    ws.onmessage = (evt) => {
      let json: unknown
      try {
        json = JSON.parse(String(evt.data))
      } catch {
        return
      }
      const parsed = RoomServerEventSchema.safeParse(json)
      if (!parsed.success) return
      const event = parsed.data
      const t = messages[localeRef.current]

      switch (event.type) {
        case 'room_ready':
          // Wait until both participants are connected before entering chatting phase
          if (event.peerConnected) {
            chatStartedAtRef.current = Date.now()
            setPhase('chatting')
          }
          break
        case 'peer_joined':
          if (chatStartedAtRef.current === null) {
            chatStartedAtRef.current = Date.now()
          }
          setPhase('chatting')
          if (event.regionVisible) {
            setRegionRevealed(true)
            setPeerCountry(event.country ?? null)
            if (event.country && !mapRecordedRef.current) {
              mapRecordedRef.current = true
              recordCountryEncounter(event.country)
            }
          }
          break
        case 'region_revealed':
          setRegionRevealed(true)
          setPeerCountry(event.country)
          if (event.country && !mapRecordedRef.current) {
            mapRecordedRef.current = true
            recordCountryEncounter(event.country)
          }
          break
        case 'msg':
          setPeerTyping(false)
          setBubbles((prev) => [
            ...prev,
            {
              id: event.id,
              sender: event.sender,
              text: event.translatedText ?? event.text,
              ts: event.ts,
            },
          ])
          break
        case 'peer_typing':
          setPeerTyping(event.isTyping)
          break
        case 'peer_left':
          setPeerTyping(false)
          if (chatStartedAtRef.current) {
            setDurationSec(Math.max(1, Math.round((Date.now() - chatStartedAtRef.current) / 1000)))
          }
          setPhase('ended')
          setNotice(event.reason === 'reported' ? t.roomClosed : t.peerLeft)
          break
        case 'reported_ack':
          setPeerTyping(false)
          if (chatStartedAtRef.current) {
            setDurationSec(Math.max(1, Math.round((Date.now() - chatStartedAtRef.current) / 1000)))
          }
          setPhase('ended')
          setNotice(t.reportedDone)
          break
        case 'error':
          setNotice(event.message)
          break
      }
    }

    ws.onerror = () => {
      const t = messages[localeRef.current]
      setNotice(t.connFailed)
    }

    ws.onclose = () => {
      setPhase((prev) =>
        prev === 'chatting' || prev === 'connecting_room' ? 'ended' : prev,
      )
    }
  }, [])

  const startMatching = useCallback(async () => {
    closeSockets()
    setNotice(null)
    setBubbles([])
    setPeerTyping(false)
    setPeerCountry(null)
    setRegionRevealed(false)
    setPhase('matching')

    // Ensure signed HttpOnly anonymous session cookie exists before WS upgrade
    await refreshSession()

    const ws = new WebSocket(`${getWsOrigin()}/ws/match`)
    matchWsRef.current = ws

    ws.onopen = () => {
      const p = prefsRef.current
      ws.send(
        JSON.stringify({
          type: 'join_queue',
          lang: p.chatLang || localeRef.current,
          hideIp: p.hideIp,
          excludedCountries: p.excludedCountries,
          autoTranslate: p.autoTranslate,
        }),
      )
    }

    ws.onmessage = (evt) => {
      let json: unknown
      try {
        json = JSON.parse(String(evt.data))
      } catch {
        return
      }
      const parsed = MatchServerEventSchema.safeParse(json)
      if (!parsed.success) return
      const event = parsed.data

      if (event.type === 'matched') {
        matchWsRef.current = null
        connectRoom(event.roomId, event.roomToken)
      } else if (event.type === 'cooldown' || event.type === 'banned') {
        setCooldownSec(event.retryAfterSec)
        setNotice(event.reason)
        setPhase('idle')
        closeSockets()
      } else if (event.type === 'error') {
        setNotice(event.message)
        setPhase('idle')
      }
    }

    ws.onerror = () => {
      setNotice(messages[localeRef.current].connFailed)
      setPhase('idle')
    }
  }, [closeSockets, connectRoom, refreshSession])

  const sendMessage = useCallback((text: string) => {
    const ws = roomWsRef.current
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
    const ws = roomWsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return

    if (!isTyping) {
      if (typingTimerRef.current) {
        window.clearTimeout(typingTimerRef.current)
        typingTimerRef.current = null
      }
      if (isTypingActiveRef.current) {
        isTypingActiveRef.current = false
        ws.send(JSON.stringify({ type: 'typing', isTyping: false }))
      }
      return
    }

    const now = Date.now()
    if (!isTypingActiveRef.current || now - lastTypingSentAtRef.current >= TYPING_THROTTLE_MS) {
      isTypingActiveRef.current = true
      lastTypingSentAtRef.current = now
      ws.send(JSON.stringify({ type: 'typing', isTyping: true }))
    }

    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current)
    typingTimerRef.current = window.setTimeout(() => {
      isTypingActiveRef.current = false
      if (roomWsRef.current?.readyState === WebSocket.OPEN) {
        roomWsRef.current.send(JSON.stringify({ type: 'typing', isTyping: false }))
      }
    }, 2500)
  }, [])

  const stopChat = useCallback(() => {
    if (roomWsRef.current?.readyState === WebSocket.OPEN) {
      roomWsRef.current.send(JSON.stringify({ type: 'leave' }))
    }
    if (matchWsRef.current?.readyState === WebSocket.OPEN) {
      matchWsRef.current.send(JSON.stringify({ type: 'leave_queue' }))
    }
    closeSockets()
    setPhase('idle')
    setPeerTyping(false)
  }, [closeSockets])

  const nextStranger = useCallback(() => {
    if (roomWsRef.current?.readyState === WebSocket.OPEN) {
      roomWsRef.current.send(JSON.stringify({ type: 'leave' }))
    }
    void startMatching()
  }, [startMatching])

  const reportPeer = useCallback(
    (reason: ReportReason = 'harassment') => {
      const ws = roomWsRef.current
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'report', reason }))
        // Give the server a short window to flush reported_ack & close cleanly
        window.setTimeout(() => {
          if (roomWsRef.current === ws) {
            closeSockets()
          }
        }, 500)
      } else {
        closeSockets()
      }
      setPhase('ended')
      setNotice(messages[localeRef.current].reportedDone)
    },
    [closeSockets],
  )

  return {
    phase,
    bubbles,
    peerTyping,
    peerCountry,
    selfCountry,
    regionRevealed,
    notice,
    cooldownSec,
    durationSec,
    features,
    activePasses,
    refreshSession,
    startMatching,
    sendMessage,
    notifyTyping,
    stopChat,
    nextStranger,
    reportPeer,
  }
}
