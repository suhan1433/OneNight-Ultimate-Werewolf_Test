import { randomInt } from 'node:crypto'
import type { Server as HttpServer } from 'node:http'
import { Server, type Socket } from 'socket.io'
import { z } from 'zod'
import { actionSchema, controlSchema, presets, seasonSchema, type Ack, type ClientEvents, type ServerEvents } from '../../../packages/protocol'
import { Room } from './room'
import { roomLifetime, roomStorage } from './persistence'

interface SocketData { code?: string; seatId?: string }
type ChamberSocket = Socket<ClientEvents, ServerEvents, Record<string, never>, SocketData>
const name = z.string().trim().min(1).max(18).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const code = z.string().trim().toUpperCase().regex(/^[A-Z2-9]{5}$/)
const stamp = z.object({ sceneId: z.number().int().nonnegative(), commandId: z.string().uuid() })
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function attachRealtime(http: HttpServer, { path = '/socket.io', dataDir }: { path?: string; dataDir?: string } = {}) {
  const io = new Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>(http, {
    path,
    maxHttpBufferSize: 24_000,
    allowRequest(request, done) {
      const origin = request.headers.origin
      if (!origin) return done(null, true)
      const host = request.headers.host
      try { done(null, new URL(origin).host === host) } catch { done(null, false) }
    },
  })
  const storage = dataDir ? roomStorage(dataDir) : undefined
  const rooms = storage?.load(Date.now()) ?? new Map<string, Room>()
  const checkpoints = new Map<string, number>()
  function persist(room: Room) {
    if (!storage) return
    try {
      storage.save(room)
      checkpoints.set(room.code, Date.now())
    } catch (error) {
      console.error('Unable to save Chamber room', room.code, error)
    }
  }
  const publish = (room: Room, acknowledge?: () => void) => {
    const now = Date.now()
    persist(room)
    acknowledge?.()
    for (const seat of room.seats.values()) {
      if (seat.socketId) io.to(seat.socketId).emit('room:state', room.view(seat.id, now))
    }
  }
  function roomFor(id: string) {
    const room = rooms.get(id)
    if (!room) throw new Error('방을 찾을 수 없습니다. 코드를 다시 확인하세요.')
    return room
  }
  function identity(socket: ChamberSocket) {
    const room = roomFor(socket.data.code ?? '')
    const id = socket.data.seatId ?? ''
    if (room.seats.get(id)?.socketId !== socket.id) throw new Error('이 브라우저의 좌석이 해제되었습니다.')
    return { room, id }
  }
  function detach(socket: ChamberSocket) {
    const old = rooms.get(socket.data.code ?? '')
    if (old && socket.data.seatId) {
      old.disconnect(socket.data.seatId, socket.id, Date.now())
      publish(old)
    }
    socket.data.code = undefined
    socket.data.seatId = undefined
  }
  const bind = (socket: ChamberSocket, room: Room, id: string) => {
    socket.data.code = room.code
    socket.data.seatId = id
    room.lastSeen = Date.now()
  }

  io.on('connection', socket => {
    let recent = 0
    let windowStart = Date.now()
    function run<T>(ack: Ack<T>, work: () => { data: T; room: Room }) {
      if (typeof ack !== 'function') return
      const now = Date.now()
      if (now - windowStart >= 2000) { windowStart = now; recent = 0 }
      if (++recent > 32) return ack({ ok: false, message: '잠시 후 다시 시도하세요.' })
      try {
        const { data, room } = work()
        publish(room, () => ack({ ok: true, data }))
      } catch (error) {
        const message = error instanceof z.ZodError ? '입력값을 다시 확인하세요.' : error instanceof Error ? error.message : '요청을 처리하지 못했습니다.'
        ack({ ok: false, message })
      }
    }

    socket.on('room:create', (input, ack) => run(ack, () => {
      const data = z.object({ name, host: z.boolean(), config: seasonSchema.optional() }).parse(input)
      if (rooms.size >= 300) throw new Error('현재 활성 방이 많습니다. 잠시 후 다시 시도하세요.')
      let roomCode: string
      do { roomCode = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('') } while (rooms.has(roomCode))
      const room = new Room(roomCode, data.name, data.host, socket.id, data.config ?? presets.standard, Date.now())
      detach(socket)
      rooms.set(room.code, room)
      bind(socket, room, room.leaderId)
      return { room, data: room.session(room.leader) }
    }))
    socket.on('room:join', (input, ack) => run(ack, () => {
      const data = z.object({ code, name: name.optional(), role: z.enum(['player', 'spectator', 'display']) }).parse(input)
      const room = roomFor(data.code)
      if (!data.name && data.role !== 'display') throw new Error('닉네임을 입력하세요.')
      const seat = room.join(data.name ?? '공개 화면', data.role, socket.id)
      detach(socket)
      bind(socket, room, seat.id)
      return { room, data: room.session(seat) }
    }))
    socket.on('room:resume', (input, ack) => run(ack, () => {
      const data = z.object({ code, token: z.string().min(24).max(80) }).parse(input)
      const room = roomFor(data.code)
      const existing = room.seats.get(socket.data.seatId ?? '')
      if (socket.data.code === room.code && existing?.token === data.token && existing.socketId === socket.id) {
        return { room, data: room.session(existing) }
      }
      const seat = room.resume(data.token, socket.id)
      if (socket.data.code !== room.code || socket.data.seatId !== seat.id) detach(socket)
      bind(socket, room, seat.id)
      return { room, data: room.session(seat) }
    }))
    socket.on('season:configure', (input, ack) => run(ack, () => {
      const { room, id } = identity(socket)
      room.configure(id, seasonSchema.parse(input))
      return { data: undefined, room }
    }))
    socket.on('room:bot', (input, ack) => run(ack, () => {
      const { room, id } = identity(socket)
      const data = z.object({ count: z.number().int().min(0).max(12) }).parse(input)
      room.bots(id, data.count)
      return { data: undefined, room }
    }))
    socket.on('game:action', (input, ack) => run(ack, () => {
      const { room, id } = identity(socket)
      const data = stamp.extend({ action: actionSchema }).parse(input)
      room.action(id, data, data.action, Date.now())
      return { data: undefined, room }
    }))
    socket.on('host:command', (input, ack) => run(ack, () => {
      const { room, id } = identity(socket)
      const data = stamp.extend({ command: controlSchema }).parse(input)
      room.command(id, data, data.command, Date.now())
      return { data: undefined, room }
    }))
    socket.on('disconnect', () => detach(socket))
  })

  const timer = setInterval(() => {
    const now = Date.now()
    for (const [id, room] of rooms) {
      if (now - room.lastSeen > roomLifetime) {
        room.actor.stop()
        rooms.delete(id)
        checkpoints.delete(id)
        try { storage?.delete(id) } catch (error) { console.error('Unable to clean Chamber room', id, error) }
        continue
      }
      const revision = room.revision
      try {
        room.tick(now)
        if (room.revision !== revision) publish(room)
        else if (now - (checkpoints.get(id) ?? 0) >= 60_000) persist(room)
      } catch (error) {
        console.error('Chamber tick failed', room.code, error)
      }
    }
  }, 180)
  timer.unref()
  http.once('close', () => clearInterval(timer))
  return io
}
