import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Difficulty } from '../protocol'
import { echoArchive, generateEcho } from './echo-archive'
import { candidates, generateCode, matches, sealedCode } from './sealed-code'

const players = ['a', 'b', 'c'].map(id => ({ id, tokens: 0 }))
const config = { difficulty: 'standard' as const, rounds: 2, seconds: 35 }

test('all published code clues have exactly one solution from the allowed distinct digits', () => {
  for (const level of ['easy', 'standard', 'hard'] satisfies Difficulty[]) {
    for (let seed = 71; seed < 92; seed++) {
      const puzzle = generateCode(seed * 2927, level)
      const solutions = candidates(puzzle.slots, puzzle.maxDigit).filter(code => puzzle.clues.every(clue => matches(code, clue)))
      assert.deepEqual(solutions, [puzzle.answer])
      assert.ok(puzzle.clues.length >= 2)
      assert.ok(puzzle.clues.every((_, omitted) => {
        const remaining = puzzle.clues.filter((__, index) => index !== omitted)
        return candidates(puzzle.slots, puzzle.maxDigit).some(code =>
          code.some((digit, index) => digit !== puzzle.answer[index]) && remaining.every(clue => matches(code, clue)))
      }))
    }
  }
})

test('code answers are private until reveal and malformed or repeat attempts cannot score', () => {
  const start = sealedCode.init(players, config, 65)
  const correct = start.puzzle.answer
  assert.throws(() => sealedCode.onPlayerAction(start, 'a', { type: 'code', digits: [1, 1, 2, 3] }, 200), /서로 다른/)
  assert.throws(() => sealedCode.onPlayerAction(start, 'a', { type: 'code', digits: [1, 8, 2, 3] }, 200), /서로 다른/)
  const submitted = sealedCode.onPlayerAction(start, 'a', { type: 'code', digits: correct }, 200)
  assert.throws(() => sealedCode.onPlayerAction(submitted, 'a', { type: 'pass' }, 300), /이미 제출/)
  assert.equal(sealedCode.getPublicView(submitted).result, undefined)
  assert.equal(sealedCode.getPublicView(submitted).mine, undefined)
  assert.equal(sealedCode.getHostView(submitted, { full: false }).submissions, undefined)
  assert.deepEqual(sealedCode.getPlayerView(submitted, 'a').mine, { type: 'code', digits: correct })
  const wrong = [...correct].reverse()
  const finished = sealedCode.onTimeout(sealedCode.onPlayerAction(submitted, 'b', { type: 'code', digits: wrong }, 150))
  assert.deepEqual(sealedCode.getResult(finished).ranking.map(row => [row.id, row.score, row.rank]), [['a', 1, 1], ['b', 0, 2], ['c', 0, 2]])
  assert.deepEqual(sealedCode.getPublicView(finished).result?.answer, correct)
  assert.equal(sealedCode.onTimeout(finished), finished)
  assert.deepEqual(sealedCode.nextRound(finished).scores, finished.scores)
})

test('memory never publishes questions during observation or the solution during recall', () => {
  const start = echoArchive.init(players, config, 44)
  const observation = echoArchive.getPublicView(start)
  assert.equal(observation.visible?.length, 9)
  assert.equal(observation.prompts, undefined)
  assert.equal(echoArchive.getHostView(start, { full: true }).prompts, undefined)
  assert.throws(() => echoArchive.onPlayerAction(start, 'a', { type: 'pass' }, 200), /제출할 수 없습니다/)
  assert.ok(echoArchive.endObservation)
  const recall = echoArchive.endObservation(start)
  const projection = echoArchive.getPublicView(recall)
  assert.equal(projection.visible, undefined)
  assert.equal(projection.prompts?.length, 4)
  assert.equal(new Set(projection.prompts).size, 4)
  const perfect = start.puzzle.prompts.map(index => start.puzzle.visible[index])
  const partial = [perfect[0], null, (perfect[2] + 1) % start.puzzle.glyphCount, perfect[3]]
  let submitted = echoArchive.onPlayerAction(recall, 'a', { type: 'recall', values: perfect }, 110)
  submitted = echoArchive.onPlayerAction(submitted, 'b', { type: 'recall', values: partial }, 260)
  assert.throws(() => echoArchive.onPlayerAction(submitted, 'c', { type: 'recall', values: [0, 0, 0] }, 110), /범위/)
  assert.equal(echoArchive.getHostView(submitted, { full: false }).result, undefined)
  assert.equal(echoArchive.getHostView(submitted, { full: true }).visible, undefined)
  assert.equal(echoArchive.getPlayerView(submitted, 'b').mine?.type, 'recall')
  const finished = echoArchive.onTimeout(submitted)
  assert.deepEqual(echoArchive.getResult(finished).ranking.map(row => row.score), [4, 2, 0])
  assert.deepEqual(echoArchive.getPublicView(finished).result?.answer, perfect)
  assert.equal(echoArchive.getPublicView(echoArchive.nextRound(finished)).status, 'observation')
  assert.notDeepEqual(echoArchive.restartRound(recall).puzzle, recall.puzzle)
  assert.equal(generateEcho(23, 'hard').layout, 12)
})
