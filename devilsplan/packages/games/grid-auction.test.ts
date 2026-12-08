import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardSelection, type Difficulty } from '../protocol'
import { createBoard, gridAuction } from './grid-auction'

test('generated boards provide a reachable target at all three difficulties', () => {
  for (const difficulty of ['easy', 'standard', 'hard'] satisfies Difficulty[]) {
    for (let seed = 0; seed < 32; seed++) {
      const board = createBoard(seed, difficulty)
      const matches = board.values.flatMap((_, a) => board.values.slice(a + 1).map((_, j) => boardSelection(board, [a, a + j + 1])))
      assert.ok(matches.some(choice => !choice.sealed && choice.area >= 2 && choice.area <= board.limit && choice.total === board.target))
      assert.deepEqual(createBoard(seed, difficulty), board)
    }
  }
})

test('a larger bid claims the same rectangle and every submitted bid is spent', () => {
  const init = gridAuction.init([{ id: 'a', tokens: 2 }, { id: 'b', tokens: 0 }], { seconds: 40, rounds: 2, difficulty: 'easy' }, 42)
  const winning = gridAuction.botPolicy(init, 'a', 'easy')
  assert.equal(winning.type, 'claim')
  const first = gridAuction.onPlayerAction(init, 'a', { ...winning, bid: 1 }, 4000)
  const second = gridAuction.onPlayerAction(first, 'b', { ...winning, bid: 2 }, 5500)
  assert.deepEqual(init.entries, {})
  assert.throws(() => gridAuction.onPlayerAction(second, 'a', { type: 'pass' }, 6000), /이미 제출/)
  assert.throws(() => gridAuction.onPlayerAction(first, 'b', { ...winning, bid: 8 }, 5000), /칩이 부족/)
  assert.equal(gridAuction.getPublicView(second).mine, undefined)
  assert.equal(gridAuction.getHostView(second, { full: false }).submissions, undefined)
  assert.deepEqual(gridAuction.getPlayerView(second, 'a').mine, { ...winning, bid: 1 })
  assert.equal(gridAuction.getHostView(second, { full: true }).submissions?.b?.type, 'claim')
  const final = gridAuction.onTimeout(second)
  assert.equal(final.claims?.find(claim => claim.playerId === 'a')?.verdict, 'outbid')
  assert.equal(final.claims?.find(claim => claim.playerId === 'b')?.verdict, 'won')
  assert.deepEqual(final.balances, { a: 7, b: 4 })
  assert.equal(gridAuction.getResult(final).ranking[0].id, 'b')
  assert.deepEqual(gridAuction.onTimeout(final), final)
  assert.deepEqual(gridAuction.nextRound(final).balances, final.balances)
})

test('equal high bids share an area and tie at the same rank', () => {
  const init = gridAuction.init([{ id: 'a', tokens: 0 }, { id: 'b', tokens: 0 }], { seconds: 30, rounds: 1, difficulty: 'standard' }, 102)
  const claim = gridAuction.botPolicy(init, 'a', 'standard')
  const state = gridAuction.onPlayerAction(gridAuction.onPlayerAction(init, 'a', claim, 500), 'b', claim, 600)
  const result = gridAuction.getResult(gridAuction.onTimeout(state))
  assert.deepEqual(result.ranking.map(row => row.rank), [1, 1])
  assert.equal(result.ranking[0].score, result.ranking[1].score)
})
