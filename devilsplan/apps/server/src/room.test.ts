import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { sealedCode } from '../../../packages/games/sealed-code'
import { presets, type GameAction, type SeasonConfig } from '../../../packages/protocol'
import { Room } from './room'

const options = { ...presets.standard.episodes[0].options, seconds: 10, rounds: 1 }
const schedule: SeasonConfig = { ...presets.standard, episodes: [{ gameId: 'grid-auction', options }, { gameId: 'grid-auction', options }] }
const stamp = (room: Room) => ({ commandId: randomUUID(), sceneId: room.sceneId })

test('hosted season accepts a resumed seat, awards once, eliminates, and names the cumulative winner', () => {
  const room = new Room('ABC23', '사회자', true, 'host', schedule, 0, 55)
  const a = room.join('선두', 'player', 'a')
  const b = room.join('추격', 'player', 'b')
  const c = room.join('도전자', 'player', 'c')
  const tv = room.join('TV', 'display', 'tv')
  let now = 1000
  const advance = () => room.command(room.leaderId, stamp(room), { type: 'advance' }, now += 20)
  room.command(room.leaderId, stamp(room), { type: 'start' }, now)
  advance()
  assert.equal(room.phase, 'PLAY')
  const claim = room.game!.botAction(a.id, 'hard')
  const first = stamp(room)
  room.action(a.id, first, claim, now + 5)
  room.action(a.id, first, claim, now + 10)
  assert.equal(room.view(b.id, now).game?.mine, undefined)
  assert.equal(room.view(tv.id, now).game?.submissions, undefined)
  assert.equal(room.view(room.leaderId, now).game?.submissions, undefined)
  room.disconnect(a.id, 'a', now)
  room.resume(a.token, 'a-rejoined')
  room.disconnect(a.id, 'a', now)
  assert.equal(room.view(a.id, now).roster.find(p => p.id === a.id)?.connected, true)
  assert.deepEqual(room.view(a.id, now).game?.mine, claim)
  room.action(b.id, stamp(room), { type: 'pass' }, now + 10)
  room.action(c.id, stamp(room), { type: 'pass' }, now + 10)
  const close = stamp(room)
  room.command(room.leaderId, close, { type: 'advance' }, now += 20)
  room.command(room.leaderId, close, { type: 'advance' }, now += 20)
  assert.equal(room.phase, 'PLAY')
  advance()
  assert.equal(room.phase, 'RESULT')
  assert.equal(a.points, 10)
  assert.equal(b.points, 2.5)
  assert.equal(c.points, 2.5)
  advance()
  assert.equal(room.phase, 'ELIMINATION')
  assert.equal(room.active.length, 2)
  advance()
  assert.equal(room.phase, 'NEXT')
  advance()
  const stale = stamp(room)
  room.command(room.leaderId, stamp(room), { type: 'restart' }, now)
  assert.throws(() => room.action(a.id, stale, claim, now + 1), /장면이 바뀌었습니다/)
  const final = room.game!.botAction(a.id, 'hard')
  room.action(a.id, stamp(room), final, now + 5)
  advance()
  advance()
  advance()
  assert.equal(room.phase, 'ENDING')
  assert.equal(room.winner, a.id)
  assert.equal(a.points, 20)
})

test('automatic scenes advance and resolve by the deadline with bot and player submissions', () => {
  const config: SeasonConfig = { ...schedule, episodes: schedule.episodes.slice(0, 1), elimination: 'none' }
  const room = new Room('ABC24', '참가자', false, 'a', config, 0, 120)
  room.bots(room.leaderId, 1)
  room.command(room.leaderId, stamp(room), { type: 'start' }, 0)
  const cutoff = () => room.tick(room.clock.deadline!)
  assert.equal(room.phase, 'INTRO')
  cutoff()
  assert.equal(room.phase, 'PLAY')
  const bot = room.players.find(player => player.bot)!
  const action = room.game!.botAction(room.leaderId, 'hard')
  const now = room.clock.deadline! - 7000
  room.action(room.leaderId, stamp(room), action, now)
  room.tick(now + 4000)
  assert.ok(room.game?.progress().submitted.includes(bot.id))
  if (!room.game?.progress().revealed) cutoff()
  assert.equal(room.game?.progress().revealed, true)
  cutoff()
  assert.equal(room.phase, 'RESULT')
  assert.equal(room.ranking.length, 2)
})

test('fair mode, authority, pause and expiration are enforced on the server', () => {
  const room = new Room('ABC25', '사회자', true, 'host', schedule, 0, 22)
  const a = room.join('선두', 'player', 'a')
  room.join('추격', 'player', 'b')
  assert.throws(() => room.command(a.id, stamp(room), { type: 'start' }, 0), /권한/)
  room.command(room.leaderId, stamp(room), { type: 'start' }, 0)
  room.command(room.leaderId, stamp(room), { type: 'advance' }, 0)
  const before = room.clock.deadline!
  room.command(room.leaderId, stamp(room), { type: 'pause' }, 1000)
  const pass: GameAction = { type: 'pass' }
  assert.throws(() => room.action(a.id, stamp(room), pass, 2000), /제출을 받는 중/)
  room.command(room.leaderId, stamp(room), { type: 'resume' }, 2000)
  assert.equal(room.clock.deadline, before + 1000)
  assert.throws(() => room.action(a.id, stamp(room), pass, before + 1000), /제출을 받는 중/)
  room.tick(before + 1000)
  assert.equal(room.game?.progress().revealed, true)
})

test('a hosted season automatically moves through three different games after the initial start', () => {
  const config: SeasonConfig = { ...presets.standard, episodes: presets.standard.episodes.map(episode => ({
    ...episode, options: { ...episode.options, rounds: 1 },
  })) }
  const start = 1000
  let now = start
  const room = new Room('ABC27', '사회자', true, 'host', config, start, 77)
  const first = room.join('선두', 'player', 'first')
  room.join('추격', 'player', 'second')
  room.join('도전', 'player', 'third')
  const kinds = new Set()
  const phases = new Set()
  const gameStages = new Set()
  room.command(room.leaderId, stamp(room), { type: 'start' }, now)
  for (let i = 0; i < 45 && room.phase !== 'ENDING'; i++) {
    phases.add(room.phase)
    const game = room.view(first.id, now).game
    if (room.phase === 'PLAY' && game) {
      kinds.add(game.kind)
      gameStages.add(game.status)
      if (game.status === 'open' && !game.submitted.includes(first.id)) {
        const move = room.game!.botAction(first.id, 'hard')
        room.action(first.id, stamp(room), move, now + 250)
      }
    }
    assert.ok(room.clock.deadline !== null, `automatic timer missing in ${room.phase}`)
    now = room.clock.deadline
    room.tick(now)
  }
  assert.deepEqual([...kinds], ['grid-auction', 'sealed-code', 'echo-archive'])
  assert.ok(gameStages.has('observation'))
  assert.deepEqual([...phases], ['INTRO', 'PLAY', 'RESULT', 'NEXT', 'ELIMINATION'])
  assert.equal(room.phase, 'ENDING')
  assert.equal(room.winner, first.id)
  assert.equal(room.active.length, 2)
})

test('automated memory observation closes without a host and expires private submissions at the boundary', () => {
  const config: SeasonConfig = { ...presets.standard, episodes: [{ gameId: 'echo-archive', options }] }
  const room = new Room('ABC28', '사회자', true, 'host', config, 0)
  const first = room.join('백야', 'player', 'first')
  room.join('소월', 'player', 'second')
  room.command(room.leaderId, stamp(room), { type: 'start' }, 0)
  room.tick(room.clock.deadline!)
  assert.equal(room.phase, 'PLAY')
  const view = room.view(first.id, room.clock.deadline!)
  assert.equal(view.game?.kind, 'echo-archive')
  if (view.game?.kind !== 'echo-archive') throw new Error('expected memory view')
  assert.equal(view.game.visible, undefined)
  assert.equal(view.game.prompts, undefined)
  const old = stamp(room)
  const now = room.clock.deadline!
  room.tick(now)
  const recall = room.view(first.id, now).game
  assert.equal(recall?.status, 'open')
  assert.throws(() => room.action(first.id, old, { type: 'pass' }, now + 10), /장면이 바뀌었습니다/)
})

test('a hosted expansion season auto-progresses through drive, word and fence with only the start command', () => {
  const config = { ...presets.challenge, hostVisibility: 'open' as const, episodes: presets.challenge.episodes.map(episode => ({
    ...episode, options: { ...episode.options, rounds: 1 },
  })) }
  let now = 1000
  const room = new Room('NEWR3', '사회자', true, 'host', config, now, 87)
  const first = room.join('선두', 'player', 'one')
  room.join('추격', 'player', 'two')
  room.join('도전', 'player', 'three')
  const tv = room.join('TV', 'display', 'tv')
  const modes = new Set()
  const visited = new Set()
  room.command(room.leaderId, stamp(room), { type: 'start' }, now)
  for (let i = 0; i < 120 && room.phase !== 'ENDING'; i++) {
    visited.add(room.phase)
    const game = room.view(first.id, now).game
    if (room.phase === 'PLAY' && game?.kind === 'word-trace' && game.stage === 'envelopes') {
      const restored = Room.restore(room.snapshot(), now)
      assert.deepEqual(restored.snapshot().usedWordProblems, room.snapshot().usedWordProblems)
    }
    if (room.phase === 'PLAY' && game?.status === 'open') {
      modes.add(game.kind)
      if (game.kind === 'limit-drive') {
        assert.ok('stage' in game)
        if (game.stage === 'open-card') {
          room.action(first.id, stamp(room), { type: 'drive-open', card: 1 }, now + 190)
          const view = room.view(tv.id, now + 195).game
          assert.ok(view?.kind === 'limit-drive' && 'stage' in view)
          assert.equal(view.hand, undefined)
          assert.equal(view.seats.find(seat => seat.playerId === first.id)?.cards.filter(card => card !== null).length, 1)
          const host = room.view(room.leaderId, now + 195)
          assert.deepEqual(host.broadcastGame, view)
          assert.ok(host.game?.kind === 'limit-drive' && 'stage' in host.game)
          assert.equal(host.game.seats.find(seat => seat.playerId === first.id)?.cards.filter(card => card !== null).length, 3)
          const restored = Room.restore(room.snapshot(), now + 195)
          assert.deepEqual(restored.view(tv.id, now + 195).game, view)
        } else if (game.stage === 'first-bet' && game.turn) {
          const view = room.view(game.turn, now).game
          assert.ok(view?.kind === 'limit-drive' && 'stage' in view && view.betting)
          room.action(game.turn, stamp(room), view.betting.current
            ? { type: 'drive-bet', choice: 'call' }
            : { type: 'drive-raise', total: view.betting.cap }, now)
          continue
        } else if (game.stage === 'second-bet' && game.turn) {
          room.action(game.turn, stamp(room), { type: 'drive-bet', choice: game.turn === first.id ? 'call' : 'fold' }, now)
          continue
        }
      } else if (game.kind === 'word-trace') {
        if (game.stage === 'hints') assert.equal(room.clock.deadline! - now, 120_000)
        if (game.stage === 'guess') {
          assert.equal(room.clock.deadline! - now, 30_000)
          assert.ok(game.setter)
          const setter = room.view(game.setter, now).game
          if (game.setter !== first.id && setter?.kind === 'word-trace' && setter.secretWord) {
            room.action(first.id, stamp(room), { type: 'word-text', text: setter.secretWord }, now + 250)
          }
        }
      } else if (game.kind === 'fenceworks') {
        room.action(first.id, stamp(room), room.game!.botAction(first.id, 'hard'), now + 240)
      }
      assert.equal(room.view(tv.id, now + 300).game?.mine, undefined)
    }
    assert.ok(room.clock.deadline !== null)
    now = room.clock.deadline
    room.tick(now)
  }
  assert.deepEqual([...modes], ['limit-drive', 'word-trace', 'fenceworks'])
  assert.deepEqual([...visited], ['INTRO', 'PLAY', 'RESULT', 'NEXT', 'ELIMINATION'])
  assert.equal(room.phase, 'ENDING')
  assert.equal(room.winner, first.id)
})

test('single-game mode starts the selected game immediately and returns to a reusable lobby after results', () => {
  const config: SeasonConfig = { ...schedule, survival: false, singleGame: { gameId: 'sealed-code', options } }
  const room = new Room('SOLO2', '첫째', false, 'first', config, 0)
  const second = room.join('둘째', 'player', 'second')
  room.command(room.leaderId, stamp(room), { type: 'start' }, 100)
  assert.equal(room.phase, 'PLAY')
  const game = room.view(second.id, 100).game
  assert.equal(game?.kind, 'sealed-code')
  assert.equal(room.clock.deadline, 10_100)
  const state = room.game!.snapshot() as ReturnType<typeof sealedCode.init>
  room.action(room.leaderId, stamp(room), { type: 'code', digits: state.puzzle.answer }, 200)
  room.action(second.id, stamp(room), { type: 'pass' }, 200)
  room.tick(room.clock.deadline!)
  room.tick(room.clock.deadline!)
  assert.equal(room.phase, 'RESULT')
  assert.equal(room.clock.deadline, null)
  assert.deepEqual(room.ranking.map(row => [row.rank, row.score]), [[1, 1], [2, 0]])
  assert.ok(room.players.every(player => player.points === 0 && player.tokens === 0 && !player.eliminated))
  assert.throws(() => room.command(second.id, stamp(room), { type: 'lobby' }, 30_000), /권한/)
  const restored = Room.restore(room.snapshot(), 30_000)
  assert.equal(restored.phase, 'RESULT')
  restored.command(restored.leaderId, stamp(restored), { type: 'lobby' }, 30_100)
  assert.equal(restored.phase, 'LOBBY')
  assert.equal(restored.game, undefined)
  assert.equal(restored.ranking.length, 0)
  restored.command(restored.leaderId, stamp(restored), { type: 'start' }, 30_200)
  assert.equal(restored.phase, 'PLAY')
  assert.equal(restored.view(second.id, 30_200).game?.kind, 'sealed-code')
})

test('old preparation snapshots resume at a fresh main match', () => {
  const room = new Room('LEG33', '첫째', false, 'first', schedule, 0)
  room.join('둘째', 'player', 'second')
  const snapshot = room.snapshot()
  for (const phase of ['RULE', 'PRACTICE'] as const) {
    const restored = Room.restore({ ...snapshot, phase }, 5000)
    assert.equal(restored.phase, 'PLAY')
    assert.equal(restored.sceneId, snapshot.sceneId + 1)
    assert.equal(restored.clock.deadline, 15_000)
    assert.equal(restored.view(restored.leaderId, 5000).game?.kind, 'grid-auction')
  }
})
