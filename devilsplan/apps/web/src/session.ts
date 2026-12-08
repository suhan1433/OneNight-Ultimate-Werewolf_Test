'use client'

import { io, type Socket } from 'socket.io-client'
import { create } from 'zustand'
import { seasonSchema, type Ack, type ClientEvents, type Reply, type RoomView, type SeasonConfig, type ServerEvents, type Session } from '../../../packages/protocol'

export interface Preferences { music: number; effects: number; reduced: boolean; voice: boolean | null }
const defaults: Preferences = { music: 18, effects: 65, reduced: false, voice: null }
interface Store {
  room: RoomView | null
  status: 'connecting' | 'online' | 'offline'
  error: string
  busy: boolean
  preferences: Preferences
}

export const useChamber = create<Store>(() => ({
  room: null, status: 'connecting', error: '', busy: false, preferences: defaults,
}))

let socket: Socket<ServerEvents, ClientEvents> | undefined
let session: Session | null = null
let initialCode = ''
let displayCode = ''
let initialized = false

function savedSession(code: string): Session | null {
  try {
    const raw = localStorage.getItem(code ? `chamber.session.${code}` : 'chamber.last-room')
    if (!raw) return null
    const data = JSON.parse(raw) as Session
    return data.code && data.token && data.role !== 'display' ? data : null
  } catch {
    return null
  }
}
function storeSession(value: Session) {
  session = value
  if (value.role !== 'display') {
    try {
      localStorage.setItem(`chamber.session.${value.code}`, JSON.stringify(value))
      localStorage.setItem('chamber.last-room', JSON.stringify(value))
    } catch {}
  }
  const url = new URL(location.href)
  url.search = ''
  url.searchParams.set(value.role === 'display' ? 'display' : 'room', value.code)
  if (value.role === 'spectator') url.searchParams.set('watch', '1')
  history.replaceState(null, '', url)
}
function clearSession(forgetSeat = true) {
  if (session && session.role !== 'display') {
    try {
      if (forgetSeat) localStorage.removeItem(`chamber.session.${session.code}`)
      const last = savedSession('')
      if (last?.code === session.code) localStorage.removeItem('chamber.last-room')
    } catch {}
  }
  session = null
}
export function setError(error: string) { useChamber.setState({ error }) }

export function initialize() {
  if (initialized) return
  initialized = true
  const params = new URLSearchParams(location.search)
  initialCode = params.get('room')?.toUpperCase() ?? ''
  displayCode = params.get('display')?.toUpperCase() ?? ''
  try {
    useChamber.setState({ preferences: { ...defaults, ...JSON.parse(localStorage.getItem('chamber.preferences') ?? '{}') } })
  } catch {}
  socket = io({ autoConnect: false, timeout: 6000, path: `${process.env.NEXT_PUBLIC_CHAMBER_BASE_PATH || ''}/socket.io` })
  socket.on('room:state', room => {
    if (session?.code !== room.code) return
    const previous = useChamber.getState().room
    if (previous?.code === room.code && JSON.stringify(previous.config) === JSON.stringify(room.config)) room.config = previous.config
    useChamber.setState({ room, status: 'online' })
  })
  socket.on('disconnect', () => useChamber.setState({ status: 'offline' }))
  socket.on('connect_error', () => useChamber.setState({ status: 'offline' }))
  socket.on('connect', () => {
    useChamber.setState({ status: 'online' })
    if (displayCode) {
      if (session?.role === 'display') {
        void send('room:resume', { code: session.code, token: session.token }).then(ok => {
          if (!ok && socket?.connected) void send('room:join', { code: displayCode, role: 'display' })
        })
      } else void send('room:join', { code: displayCode, role: 'display' })
      return
    }
    session ??= params.has('preset') ? null : savedSession(initialCode)
    if (!session) return
    void send('room:resume', { code: session.code, token: session.token }).then(ok => {
      if (!ok && socket?.connected && useChamber.getState().error.includes('찾을 수 없')) {
        clearSession()
        useChamber.setState({ room: null })
      }
    })
  })
  socket.connect()
}

type EventName = keyof ClientEvents
type Input<E extends EventName> = Parameters<ClientEvents[E]>[0]
type Output<E extends EventName> = Parameters<ClientEvents[E]>[1] extends Ack<infer Result> ? Result : never

export async function send<E extends EventName>(event: E, data: Input<E>) {
  if (!socket?.connected) {
    setError('서버에 연결 중입니다. 연결이 돌아오면 다시 시도하세요.')
    return false
  }
  if (useChamber.getState().busy) return false
  useChamber.setState({ busy: true, error: '' })
  try {
    const currentSocket = socket
    const response = await new Promise<Reply<Output<E>>>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('서버 응답 시간이 초과됐습니다.')), 7000)
      const emit = currentSocket.emit.bind(currentSocket) as (name: E, data: Input<E>, ack: Ack<Output<E>>) => void
      emit(event, data, reply => {
        window.clearTimeout(timer)
        if (reply.ok && (event === 'room:create' || event === 'room:join' || event === 'room:resume')) storeSession(reply.data as Session)
        resolve(reply)
      })
    })
    if (!response.ok) {
      setError(response.message)
      return false
    }
    return true
  } catch (error) {
    setError(error instanceof Error ? error.message : '연결 상태를 확인하세요.')
    return false
  } finally {
    useChamber.setState({ busy: false })
  }
}

export function leave() {
  clearSession(false)
  initialCode = ''
  displayCode = ''
  history.replaceState(null, '', location.pathname)
  useChamber.setState({ room: null, error: '' })
  socket?.disconnect().connect()
}

export function preference<K extends keyof Preferences>(key: K, value: Preferences[K]) {
  const preferences = { ...useChamber.getState().preferences, [key]: value }
  useChamber.setState({ preferences })
  try { localStorage.setItem('chamber.preferences', JSON.stringify(preferences)) } catch {}
}

export function sharePreset(config: SeasonConfig) {
  const url = new URL(location.pathname, location.origin)
  url.searchParams.set('preset', btoa(JSON.stringify(config)))
  return url.toString()
}
export function readPreset(raw: string | null) {
  if (!raw || raw.length > 4000) return undefined
  try {
    const parsed = seasonSchema.safeParse(JSON.parse(atob(raw)))
    return parsed.success ? parsed.data : undefined
  } catch { return undefined }
}
