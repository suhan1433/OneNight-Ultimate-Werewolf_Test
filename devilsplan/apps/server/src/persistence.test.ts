import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { presets } from '../../../packages/protocol'
import { roomLifetime, roomStorage } from './persistence'
import { Room } from './room'

test('disk snapshots restore a live round, role-specific submissions, and the resume token', () => {
  const directory = mkdtempSync(join(tmpdir(), 'chamber-room-'))
  try {
    const at = Date.now()
    const store = roomStorage(directory)
    const config = { ...presets.standard, episodes: presets.standard.episodes.slice(0, 1) }
    const room = new Room('ZXCV2', '사회자', true, 'host', config, at)
    const player = room.join('백야', 'player', 'first')
    const second = room.join('석양', 'player', 'second')
    const stamp = () => ({ commandId: randomUUID(), sceneId: room.sceneId })
    room.command(room.leaderId, stamp(), { type: 'start' }, at)
    room.command(room.leaderId, stamp(), { type: 'advance' }, at)
    const move = room.game!.botAction(player.id, 'hard')
    const submittedStamp = stamp()
    room.action(player.id, submittedStamp, move, at + 700)
    store.save(room)
    const rawFile = join(directory, 'ZXCV2.json')
    assert.equal(statSync(rawFile).mode & 0o777, 0o600)
    assert.equal(readFileSync(rawFile, 'utf8').includes('socketId'), false)
    const restored = roomStorage(directory).load(at + 1000).get('ZXCV2')!
    assert.equal(restored.phase, 'PLAY')
    assert.deepEqual(restored.clock, room.clock)
    assert.equal(restored.action(player.id, submittedStamp, move, at + 1500), undefined)
    restored.resume(player.token, 'first-new')
    assert.deepEqual(restored.view(player.id, at).game?.mine, move)
    assert.equal(restored.view(second.id, at).game?.mine, undefined)
    assert.equal(restored.view(restored.leaderId, at).game?.submissions, undefined)
    assert.equal(restored.view(player.id, at).roster.find(seat => seat.id === player.id)?.connected, true)
    restored.tick(restored.clock.deadline!)
    assert.equal(restored.game?.progress().revealed, true)
    assert.equal(store.load(at + roomLifetime + 1).has(room.code), false)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
