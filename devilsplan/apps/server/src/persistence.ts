import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Room, type RoomSnapshot } from './room'

const codeFile = /^([A-Z2-9]{5})\.json$/
export const roomLifetime = 45 * 60_000

export function roomStorage(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = (code: string) => join(directory, `${code}.json`)
  return {
    load(now: number) {
      const rooms = new Map<string, Room>()
      for (const name of readdirSync(directory)) {
        const match = codeFile.exec(name)
        if (!match) continue
        const code = match[1]
        try {
          const snapshot = JSON.parse(readFileSync(file(code), 'utf8')) as RoomSnapshot
          if (snapshot.code !== code) continue
          if (now - snapshot.lastSeen > roomLifetime) rmSync(file(code), { force: true })
          else rooms.set(code, Room.restore(snapshot, now))
        } catch (error) {
          console.error('Unable to restore a saved Chamber room', code, error)
        }
      }
      return rooms
    },
    save(room: Room) {
      const filename = file(room.code)
      const temporary = filename + '.tmp'
      writeFileSync(temporary, JSON.stringify(room.snapshot()), { mode: 0o600 })
      renameSync(temporary, filename)
    },
    delete(code: string) { rmSync(file(code), { force: true }) },
  }
}
