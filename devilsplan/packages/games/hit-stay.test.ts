import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hitStay } from './hit-stay'

const config = { seconds: 35, rounds: 1, difficulty: 'standard' as const }
const players = ['a', 'b', 'c'].map(id => ({ id, tokens: 0 }))
type State = ReturnType<typeof hitStay.init>
function action(state: State, id: string, move: Parameters<typeof hitStay.onPlayerAction>[2]) {
  return hitStay.onPlayerAction(state, id, move, 0)
}

function start(balances?: State['balances']) {
  const game = hitStay.init(players, config, 53)
  return hitStay.onTimeout(hitStay.onTimeout({ ...game, lead: 'a', balances: balances ?? game.balances }))
}
const check = (state: State, id: string) => action(state, id, { type: 'drive-bet', choice: 'call' })
const fold = (state: State, id: string) => action(state, id, { type: 'drive-bet', choice: 'fold' })
const hit = (state: State, id: string) => action(state, id, { type: 'drive-hit', choice: 'hit' })
const stay = (state: State, id: string) => action(state, id, { type: 'drive-hit', choice: 'stay' })

test('lottery, one 35-card pack, D8 and private deal', () => {
  const seats = Array.from({ length: 11 }, (_, index) => ({ id: String(index), tokens: 0 }))
  const leads = new Set<string>()
  const limits = new Set<number>()
  for (let seed = 0; seed < 40; seed++) {
    let state = hitStay.init(seats, config, seed * 9137)
    assert.equal(state.stage, 'lots')
    leads.add(state.lead)
    state = hitStay.onTimeout(state)
    assert.equal(state.stage, 'roll')
    assert.equal(hitStay.getPublicView(state).pot, 11)
    assert.equal(hitStay.getPublicView(state).limit, undefined)
    state = hitStay.onTimeout(state)
    limits.add(state.limit!)
    const counts = new Map<number, number>()
    for (const card of [...state.deck, ...Object.values(state.hands).flatMap(hand => hand.initial)]) {
      counts.set(card, (counts.get(card) ?? 0) + 1)
    }
    assert.deepEqual(Array.from(counts).sort(([a], [b]) => a - b), [[-1, 7], [1, 7], [2, 6], [3, 5], [4, 4], [5, 3], [6, 2], [7, 1]])
    assert.equal(state.deck.length, 2)
    assert.equal(hitStay.getPlayerView(state, '0').hand?.initial.length, 3)
    assert.ok(hitStay.getPublicView(state).seats.every(seat => seat.cards.every(card => card === null)))
  }
  assert.ok(leads.size > 1)
  assert.deepEqual([...limits].sort((a, b) => a - b), [5, 6, 7, 8, 9, 10, 11, 12])
  assert.throws(() => hitStay.init([...seats, { id: 'extra', tokens: 0 }], config, 73), /2–11명/)
})

test('each betting street uses its own target, reopens after raises, and caps at the short stack', () => {
  let state = start({ a: 30, b: 10, c: 26 })
  assert.throws(() => action(state, 'a', { type: 'drive-raise', total: 3 }), /공개할/)
  for (const id of state.order) state = action(state, id, { type: 'drive-open', card: 1 })
  assert.deepEqual(hitStay.getPublicView(state).seats[0].cards, [null, state.hands.a.initial[1], null])
  assert.throws(() => check(state, 'b'), /내 차례/)
  assert.deepEqual(hitStay.getPlayerView(state, 'a').betting, { due: 0, current: 0, cap: 9, committed: 0 })
  assert.throws(() => action(state, 'a', { type: 'drive-raise', total: 10 }), /베팅 금액/)
  state = check(state, 'a')
  state = action(state, 'b', { type: 'drive-raise', total: 3 })
  assert.deepEqual(state.pending, ['c', 'a'])
  state = check(state, 'c')
  state = check(state, 'a')
  for (const id of state.order) state = stay(state, id)
  assert.equal(state.stage, 'second-bet')
  assert.deepEqual(hitStay.getPlayerView(state, 'a').betting, { due: 0, current: 0, cap: 6, committed: 0 })
  state = action(state, 'a', { type: 'drive-raise', total: 6 })
  const previous = hitStay.getProgress(state).stage
  state = hitStay.onTimeout(state)
  assert.equal(state.hands.b.folded, true)
  assert.notEqual(hitStay.getProgress(state).stage, previous)
  state = fold(state, 'c')
  state = hitStay.onTimeout(state)
  assert.deepEqual(state.balances, { a: 38, b: 6, c: 22 })
  assert.equal(state.result?.entries.find(row => row.playerId === 'a')?.payout, 18)
  assert.equal(hitStay.getPublicView(state).seats.find(row => row.playerId === 'b')?.cards.filter(card => card !== null).length, 1)
})

test('HIT remains available at the limit and after busting, ends only on STAY or an empty deck', () => {
  let state = start()
  state = { ...state, stage: 'draw', limit: 7, pending: ['a', 'b', 'c'], deck: [1, 1, -1], hands: {
    ...state.hands, a: { ...state.hands.a, initial: [2, 2, 2] },
  } }
  state = hit(state, 'a')
  assert.deepEqual(state.pending, ['b', 'c', 'a'])
  state = stay(stay(state, 'b'), 'c')
  state = hit(state, 'a')
  assert.deepEqual(state.pending, ['a'])
  state = hit(state, 'a')
  assert.deepEqual(state.hands.a.hits, [1, 1, -1])
  assert.equal(state.stage, 'second-bet')
})

test('settlement prioritizes card count and splits a tie or all-bust pot clockwise', () => {
  const ready = start()
  const setup = (limit: number, aHits: number[], bHits: number[]) => ({
    ...ready, limit, stage: 'ready' as const, pending: [],
    hands: {
      a: { ...ready.hands.a, stake: 3, initial: [2, 2, 2], hits: aHits },
      b: { ...ready.hands.b, stake: 3, initial: [2, 2, 2], hits: bHits },
      c: { ...ready.hands.c, stake: 1, folded: true },
    },
  })
  const pay = (state: State) => hitStay.onTimeout(state).result
  assert.deepEqual(pay(setup(7, [1], [2, -1]))?.entries.map(row => row.payout), [0, 7, 0])
  const tie = pay(setup(7, [1], [1]))
  assert.equal(tie?.split, 'tie')
  assert.deepEqual(tie?.entries.map(row => row.payout), [4, 3, 0])
  const bust = pay(setup(5, [4], []))
  assert.equal(bust?.split, 'all-bust')
  assert.deepEqual(bust?.entries.map(row => row.payout), [4, 3, 0])
  assert.deepEqual(bust?.entries.map(row => row.busted), [true, true, false])
})

test('survival ignores the configured round count, rotates over eliminated seats and raises the ante', () => {
  let state = start()
  state = { ...state, stage: 'ready', pending: [], round: 10,
    hands: {
      a: { ...state.hands.a, stake: 30, folded: true },
      b: { ...state.hands.b, stake: 1, folded: true },
      c: { ...state.hands.c, stake: 1 },
    },
  }
  state = hitStay.onTimeout(state)
  assert.deepEqual(state.out, { a: 10 })
  assert.equal(hitStay.getProgress(state).hasNextRound, true)
  state = hitStay.nextRound(state)
  assert.equal(state.lead, 'b')
  assert.equal(state.ante, 2)
  assert.deepEqual(state.order, ['b', 'c'])
  assert.equal(hitStay.getPublicView(state).pot, 4)
  state = hitStay.onTimeout(state)
  state = { ...state, round: 20, stage: 'ready', pending: [],
    hands: { b: { ...state.hands.b, stake: 29, folded: true }, c: state.hands.c },
  }
  state = hitStay.onTimeout(state)
  assert.deepEqual(state.out, { a: 10, b: 20 })
  assert.equal(hitStay.getProgress(state).hasNextRound, false)
  assert.deepEqual(hitStay.getResult(state).ranking.map(({ id, rank, score }) => [id, rank, score]), [['c', 1, 90], ['b', 2, 0], ['a', 3, 0]])
  assert.equal(hitStay.getProgress(hitStay.init(players, { ...config, practice: true }, 53)).hasNextRound, false)
})
