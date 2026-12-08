import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FenceBoard } from '../protocol'
import { edgeCount, evaluateFence, fenceClueMismatches, horizontal, singleFenceLoop, vertical } from '../protocol/fence'
import { fenceworks } from './fenceworks'
import { legacyLimitDrive, limitDrive } from './limit-drive'
import { isDictionaryWord, lookupGuessCosine } from './word-dictionary'
import { wordCosine } from './word-embeddings'
import dossiers from './word-dossiers.json'
import { drawWordProblems, legacyWordTrace, wordTrace } from './word-trace'

const players = ['a', 'b', 'c'].map(id => ({ id, tokens: 0 }))
const config = { seconds: 35, rounds: 8, difficulty: 'standard' as const }
const around = (size: number, r: number, c: number) => [
  horizontal(size, r, c), horizontal(size, r + 1, c), vertical(size, r, c), vertical(size, r, c + 1),
]

test('both drive lanes consume the same distributions per player without publishing private heat', () => {
  let game = legacyLimitDrive.init(players, config, 62)
  game = legacyLimitDrive.onPlayerAction(game, 'a', { type: 'drive', choice: 'steady' }, 100)
  assert.equal(legacyLimitDrive.getPublicView(game).track, undefined)
  assert.equal(legacyLimitDrive.getHostView(game, { full: false }).review, undefined)
  assert.equal(legacyLimitDrive.getPlayerView(game, 'b').track?.heat, game.puzzle.start)
  const a = legacyLimitDrive.getPlayerView(game, 'a').track!
  assert.ok(a.heat > game.puzzle.start)
  assert.ok(game.puzzle.limit >= 5 && game.puzzle.limit <= 12)
  assert.deepEqual(legacyLimitDrive.getProgress(game).submitted, a.heat === game.puzzle.limit ? ['a'] : [])
  game = legacyLimitDrive.onPlayerAction(game, 'b', { type: 'drive', choice: 'steady' }, 180)
  assert.deepEqual(legacyLimitDrive.getPlayerView(game, 'b').track, a)
  if (!legacyLimitDrive.getProgress(game).submitted.includes('a')) {
    game = legacyLimitDrive.onPlayerAction(game, 'a', { type: 'drive', choice: 'bank' }, 300)
  }
  assert.throws(() => legacyLimitDrive.onPlayerAction(game, 'a', { type: 'drive', choice: 'surge' }, 500), /이미 제출/)
  game = legacyLimitDrive.onTimeout(game)
  const result = legacyLimitDrive.getPublicView(game).result!.entries
  assert.equal(result[0].points, a.bankable)
  assert.equal(result[1].points, a.bankable)
  assert.equal(result[1].outcome, a.heat === game.puzzle.limit ? 'banked' : 'timeout')
  assert.equal(result[2].points, 0)
  assert.equal(legacyLimitDrive.getResult(game).ranking[1].rank, 1)
})

test('every published HIT, STAY limit is between five and twelve', () => {
  const limits = new Set<number>()
  for (const difficulty of ['easy', 'standard', 'hard'] as const) {
    for (let seed = 0; seed < 96; seed++) {
      const game = legacyLimitDrive.init(players, { ...config, difficulty }, seed * 9181)
      assert.ok(game.puzzle.start < game.puzzle.limit)
      limits.add(game.puzzle.limit)
    }
  }
  assert.deepEqual([...limits].sort((a, b) => a - b), [5, 6, 7, 8, 9, 10, 11, 12])
})

test('a negative HIT can recover an overflow before the round locks', () => {
  const start = legacyLimitDrive.init(players, config, 18)
  const game = { ...start, puzzle: { ...start.puzzle, start: 6, limit: 19, decks: { steady: [3, 3, 3], surge: [6, 7, 7] } } }
  let exact = legacyLimitDrive.onPlayerAction(game, 'a', { type: 'drive', choice: 'surge' }, 100)
  exact = legacyLimitDrive.onPlayerAction(exact, 'a', { type: 'drive', choice: 'surge' }, 200)
  const hotter = { ...game, puzzle: { ...game.puzzle, decks: { steady: [3], surge: [7, 7] } } }
  let bust = legacyLimitDrive.onPlayerAction(hotter, 'a', { type: 'drive', choice: 'surge' }, 100)
  bust = legacyLimitDrive.onPlayerAction(bust, 'a', { type: 'drive', choice: 'surge' }, 200)
  const recoverable = { ...hotter, puzzle: { ...hotter.puzzle, decks: { steady: [3], surge: [7, 7, -1] } } }
  let recovered = legacyLimitDrive.onPlayerAction(recoverable, 'a', { type: 'drive', choice: 'surge' }, 100)
  recovered = legacyLimitDrive.onPlayerAction(recovered, 'a', { type: 'drive', choice: 'surge' }, 200)
  assert.deepEqual(legacyLimitDrive.getProgress(recovered).submitted, [])
  recovered = legacyLimitDrive.onPlayerAction(recovered, 'a', { type: 'drive', choice: 'surge' }, 300)
  assert.deepEqual(legacyLimitDrive.getProgress(recovered).submitted, ['a'])
  assert.equal(legacyLimitDrive.getPublicView(legacyLimitDrive.onTimeout(recovered)).result!.entries[0].points, 23)
  assert.deepEqual(legacyLimitDrive.getProgress(exact).submitted, ['a'])
  assert.deepEqual(legacyLimitDrive.getProgress(bust).submitted, [])
  assert.equal(legacyLimitDrive.getPublicView(legacyLimitDrive.onTimeout(exact)).result!.entries[0].points, 21)
  assert.equal(legacyLimitDrive.getPublicView(legacyLimitDrive.onTimeout(bust)).result!.entries[0].outcome, 'overload')
  assert.equal(legacyLimitDrive.getResult(legacyLimitDrive.onTimeout(bust)).ranking[0].score, 0)
})

test('word hints open for everyone and direct answers stay private until reveal', () => {
  let game = legacyWordTrace.init(players, config, 59)
  const seen = new Set<string>()
  for (let round = 0; round < config.rounds; round++) {
    const correct = game.puzzle.words[game.puzzle.answer]
    const publicView = legacyWordTrace.getPublicView(game)
    assert.equal(publicView.hints.length, 1)
    assert.equal(publicView.semanticHints?.length, 1)
    const firstTerm = publicView.semanticHints![0].term
    assert.equal(publicView.semanticHints![0].cosine, wordCosine(correct, firstTerm))
    assert.equal(publicView.result, undefined)
    assert.deepEqual(legacyWordTrace.getPublicView(game).words, [])
    assert.throws(() => legacyWordTrace.onPlayerAction(game, 'a', { type: 'word-guess', candidate: 0 }, 100), /직접 입력/)
    game = legacyWordTrace.onPlayerAction(game, 'b', { type: 'word-hint' }, 160)
    assert.equal(legacyWordTrace.getPlayerView(game, 'a').hints.length, 2)
    assert.equal(legacyWordTrace.getPlayerView(game, 'b').hints.length, 2)
    assert.equal(legacyWordTrace.getPlayerView(game, 'b').semanticHints?.length, 2)
    assert.deepEqual(legacyWordTrace.getPublicView(game).semanticHints, legacyWordTrace.getPlayerView(game, 'b').semanticHints)
    assert.equal(legacyWordTrace.getHostView(game, { full: false }).openedByPlayer, undefined)
    assert.equal(legacyWordTrace.getHostView(game, { full: true }).openedByPlayer, undefined)
    game = legacyWordTrace.onPlayerAction(game, 'c', { type: 'word-hint' }, 170)
    assert.throws(() => legacyWordTrace.onPlayerAction(game, 'c', { type: 'word-hint' }, 190), /이미 열었습니다/)
    game = legacyWordTrace.onPlayerAction(game, 'a', { type: 'word-text', text: correct }, 300)
    game = legacyWordTrace.onPlayerAction(game, 'b', { type: 'word-text', text: [...correct].map(char => char.normalize('NFD')).join(' ') }, 320)
    // Space between complete Korean syllables is ignored by the judge.
    assert.throws(() => legacyWordTrace.onPlayerAction(game, 'c', { type: 'word-text', text: 'abc123' }, 340), /사전에 있는 명사/)
    game = legacyWordTrace.onPlayerAction(game, 'c', { type: 'word-text', text: '사과' }, 350)
    assert.equal(legacyWordTrace.getPublicView(game).result, undefined)
    assert.equal(legacyWordTrace.getPlayerView(game, 'c').result, undefined)
    game = legacyWordTrace.onTimeout(game)
    const result = legacyWordTrace.getPublicView(game).result!
    assert.deepEqual(result.entries.map(row => row.points), [1, 1, 0])
    assert.equal(result.entries[0].cosine, 1)
    assert.equal(result.entries[2].cosine, lookupGuessCosine(correct, '사과'))
    assert.ok(Number.isFinite(result.entries[2].cosine))
    assert.ok(result.word)
    assert.equal(seen.has(result.word), false)
    seen.add(result.word)
    if (round + 1 < config.rounds) game = legacyWordTrace.nextRound(game)
  }
})

test('word draws cycle through the entire pool across game boundaries', () => {
  const first = drawWordProblems([], 1, 12345)
  const remaining = drawWordProblems(first.used, dossiers.length - 1, 98765)
  assert.equal(new Set(remaining.used).size, dossiers.length)
  assert.notEqual(drawWordProblems(remaining.used, 1, 12345).wordOrder[0], remaining.used.at(-1))
  const planned = wordTrace.init(players, { ...config, wordOrder: first.wordOrder }, 123)
  assert.equal(planned.envelopes.flat().length, 15)
})

test('fence scoring detects open loops, separates enclosed regions, and applies terrain values', () => {
  const board: FenceBoard = { size: 4, budget: 8, terrain: [
    'beacon', 'supply', 'field', 'field', 'field', 'waste', 'field', 'field',
    'field', 'field', 'field', 'field', 'field', 'field', 'field', 'beacon',
  ] }
  const top = around(4, 0, 0)
  const tail = around(4, 3, 3)
  assert.equal(evaluateFence(board, top.slice(1)).points, 0)
  assert.deepEqual(evaluateFence(board, [...top, ...tail]), {
    points: 8, regions: [{ cells: [0], powered: true, score: 4 }, { cells: [15], powered: true, score: 4 }],
  })
  assert.equal(evaluateFence(board, around(4, 0, 1)).points, 0)
  const corner = [horizontal(4, 0, 0), horizontal(4, 0, 1), horizontal(4, 2, 0), horizontal(4, 2, 1),
    vertical(4, 0, 0), vertical(4, 1, 0), vertical(4, 0, 2), vertical(4, 1, 2)]
  assert.equal(evaluateFence(board, corner).points, 4)
  assert.equal(edgeCount(6), 84)
})

test('a fence must form one unbranched loop and match the printed counts', () => {
  const size = 4
  const loop = around(size, 0, 0)
  const separate = around(size, 3, 3)
  const junction = around(size, 1, 1)
  assert.equal(singleFenceLoop(size, loop), true)
  assert.equal(singleFenceLoop(size, loop.slice(0, 3)), false)
  assert.equal(singleFenceLoop(size, [...loop, ...separate]), false)
  assert.equal(singleFenceLoop(size, [...loop, ...junction]), false)
  assert.equal(singleFenceLoop(size, [...loop, vertical(size, 1, 0)]), false)
  const board: FenceBoard = { size, budget: 8, terrain: Array(16).fill('beacon'), singleLoop: true, clues: [{ cell: 1, edges: 1 }] }
  assert.deepEqual(fenceClueMismatches(board, loop), [])
  assert.equal(evaluateFence(board, loop).points, 4)
  board.clues = [{ cell: 1, edges: 0 }]
  assert.equal(fenceClueMismatches(board, loop).length, 1)
  assert.equal(evaluateFence(board, loop).points, 0)
  for (const difficulty of ['easy', 'standard', 'hard'] as const) {
    for (let seed = 0; seed < 24; seed++) {
      const generated = fenceworks.init(players, { ...config, difficulty }, seed * 521)
      const suggestion = fenceworks.botPolicy(generated, 'a', difficulty)
      assert.equal(suggestion.type, 'fence')
      assert.ok(evaluateFence(generated.puzzle, suggestion.edges).points > 0)
    }
  }
})

test('fence submissions reject duplicates and overspending, hide the design, and score on the server', () => {
  let game = fenceworks.init(players, config, 451)
  const move = fenceworks.botPolicy(game, 'a', 'hard')
  assert.equal(move.type, 'fence')
  assert.throws(() => fenceworks.onPlayerAction(game, 'a', { type: 'fence', edges: [0, 0] }, 100), /울타리 예산/)
  assert.throws(() => fenceworks.onPlayerAction(game, 'a', { type: 'fence', edges: [edgeCount(game.puzzle.size)] }, 110), /울타리 예산/)
  assert.throws(() => fenceworks.onPlayerAction(game, 'a', { type: 'fence', edges: Array.from({ length: 12 }, (_, i) => i) }, 120), /울타리 예산/)
  const incorrect = fenceworks.onPlayerAction(game, 'a', { type: 'fence', edges: [0] }, 100)
  assert.throws(() => fenceworks.onPlayerAction(incorrect, 'a', move, 110), /이미 제출/)
  assert.equal(fenceworks.getPublicView(fenceworks.onTimeout(incorrect)).result?.entries[0].points, 0)
  const violating = { ...game, puzzle: { ...game.puzzle, clues: [{ cell: 0, edges: 3 }] } }
  const wrongCount = fenceworks.onPlayerAction(violating, 'a', { type: 'fence', edges: around(game.puzzle.size, 0, 0) }, 100)
  assert.equal(fenceworks.getPublicView(fenceworks.onTimeout(wrongCount)).result?.entries[0].points, 0)
  game = fenceworks.onPlayerAction(game, 'a', move, 110)
  assert.equal(fenceworks.getPublicView(game).result, undefined)
  game = fenceworks.onTimeout(game)
  assert.ok(fenceworks.getResult(game).ranking[0].score > 0)
  assert.equal(fenceworks.getPublicView(game).result?.entries[1].edges, undefined)
})

test('HIT, STAY deals and draws from one deck, keeps hidden cards private, and settles both bets', () => {
  let game = limitDrive.init(players, config, 167)
  game = { ...game, limit: 10, deck: [5, 1, -1], hands: {
    a: { ...game.hands.a, initial: [2, 2, 2] },
    b: { ...game.hands.b, initial: [1, 1, 1] },
    c: { ...game.hands.c, initial: [3, 2, 1] },
  } }
  const move = (id: string, action: Parameters<typeof limitDrive.onPlayerAction>[2]) => {
    game = limitDrive.onPlayerAction(game, id, action, 20)
  }
  const call = (id: string) => move(id, { type: 'drive-bet', choice: 'call' })
  assert.deepEqual(limitDrive.getPublicView(game).seats[0].cards, [null, null, null])
  assert.deepEqual(limitDrive.getPlayerView(game, 'a').hand?.initial, [2, 2, 2])
  assert.throws(() => move('a', { type: 'drive-hit', choice: 'hit' }), /공개할 기본 카드/)
  for (const id of ['a', 'b', 'c']) move(id, { type: 'drive-open', card: 1 })
  assert.equal(game.stage, 'first-bet')
  assert.deepEqual(limitDrive.getPublicView(game).seats[0].cards, [null, 2, null])
  assert.equal(limitDrive.getHostView(game, { full: true }).seats[0].cards[0], 2)
  assert.throws(() => call('b'), /내 차례/)
  assert.throws(() => move('a', { type: 'drive-raise', total: 31 }), /베팅 금액/)
  move('a', { type: 'drive-raise', total: 3 })
  call('b')
  move('c', { type: 'drive-bet', choice: 'fold' })

  assert.equal(game.stage, 'draw')
  move('a', { type: 'drive-hit', choice: 'hit' })
  assert.deepEqual(limitDrive.getPublicView(game).seats[0].cards, [null, 2, null, 5])
  move('b', { type: 'drive-hit', choice: 'hit' })
  assert.deepEqual(limitDrive.getPlayerView(game, 'b').hand?.hits, [1])
  move('a', { type: 'drive-hit', choice: 'hit' })
  assert.deepEqual(limitDrive.getPlayerView(game, 'a').hand?.hits, [5, -1])
  assert.equal(game.stage, 'second-bet')
  call('a')
  move('b', { type: 'drive-raise', total: 5 })
  assert.equal(limitDrive.getPlayerView(game, 'a').betting?.due, 2)
  call('a')
  assert.equal(game.stage, 'ready')
  assert.equal(limitDrive.getPublicView(game).pot, 11)
  game = limitDrive.onTimeout(game)
  assert.deepEqual(game.balances, { a: 36, b: 25, c: 29 })
  assert.deepEqual(limitDrive.getPublicView(game).seats[2].cards, [null, 2, null])
  assert.deepEqual(limitDrive.nextRound(game).balances, game.balances)
})

test('HIT, STAY supports a twelve-seat shared deal and advances timed-out stages safely', () => {
  const dozen = Array.from({ length: 12 }, (_, index) => ({ id: String(index), tokens: 0 }))
  let state = limitDrive.init(dozen, config, 147)
  assert.equal(state.deck.length + Object.values(state.hands).flatMap(hand => hand.initial).length, 105)
  for (const stage of ['open-card', 'first-bet', 'draw', 'second-bet', 'ready']) {
    assert.equal(state.stage, stage)
    assert.equal(state.result, undefined)
    state = limitDrive.onTimeout(state)
  }
  assert.equal(Object.values(state.balances).reduce((sum, chips) => sum + chips, 0), 360)
  assert.equal(state.result?.entries.length, dozen.length)
})

test('word players choose private envelopes and a fresh word before each round', () => {
  let game = wordTrace.init(players, { ...config, rounds: 2 }, 77)
  const move = (id: string, action: Parameters<typeof wordTrace.onPlayerAction>[2]) => {
    game = wordTrace.onPlayerAction(game, id, action, 0)
  }
  move('a', { type: 'word-envelope', envelope: 2 })
  assert.throws(() => move('b', { type: 'word-envelope', envelope: 2 }), /이미 선택된/)
  assert.equal(wordTrace.getPublicView(game).myEnvelope, undefined)
  assert.equal(wordTrace.getHostView(game, { full: true }).myEnvelope, undefined)
  assert.equal(wordTrace.getPlayerView(game, 'b').myEnvelope, undefined)
  move('b', { type: 'word-envelope', envelope: 1 })
  move('c', { type: 'word-envelope', envelope: 0 })
  const first = new Map<string, string>()
  for (let round = 1; round <= 2; round++) {
    assert.equal(game.stage, 'select-word')
    for (const { id } of players) {
      const envelope = wordTrace.getPlayerView(game, id).myEnvelope!
      assert.equal(envelope.words.length, 5)
      assert.ok(envelope.words.every(word => isDictionaryWord(word.text)))
      if (round === 1) first.set(id, envelope.words[0].text)
      else {
        assert.equal(envelope.words[0].used, true)
        assert.throws(() => move(id, { type: 'word-select', word: first.get(id)! }), /아직 사용하지 않은/)
      }
      move(id, { type: 'word-select', word: envelope.words[round - 1].text })
    }
    const setters = new Set()
    for (let turn = 0; turn < players.length; turn++) {
      const { setter, reward, secretWord } = wordTrace.getPublicView(game)
      assert.ok(setter)
      setters.add(setter)
      assert.equal(secretWord, undefined)
      assert.equal(reward, round)
      const word = wordTrace.getPlayerView(game, setter).secretWord!
      const guessers = players.filter(player => player.id !== setter)
      assert.equal(wordTrace.getProgress(game).stageMs, 120_000)
      assert.throws(() => move(guessers[0].id, { type: 'word-text', text: word }), /힌트를 제시/)
      assert.throws(() => move(setter, { type: 'word-clue', text: word }), /정답 자체/)
      if (round === 2 && turn === 0) {
        const before = game.scores[setter]
        for (let attempt = 1; attempt <= 3; attempt++) {
          game = wordTrace.onTimeout(game)
          assert.equal(wordTrace.getProgress(game).stageMs, 30_000)
          assert.ok(wordTrace.getPublicView(game).semanticHints?.at(-1)?.automatic)
          guessers.forEach(({ id }) => move(id, { type: 'pass' }))
          game = wordTrace.onTimeout(game)
          assert.equal(game.result?.word, attempt === 3 ? word : undefined)
          assert.equal(game.result?.entries.find(row => row.playerId === setter)?.points, attempt * 2)
          if (attempt < 3) game = wordTrace.nextRound(game)
        }
        assert.equal(game.scores[setter] - before, 12)
      } else {
        game = wordTrace.onTimeout(game)
        assert.throws(() => move(setter, { type: 'word-text', text: word }), /출제자는/)
        assert.throws(() => move(guessers[0].id, { type: 'word-text', text: 'abc123' }), /사전에 있는 명사/)
        for (const { id } of guessers) {
          move(id, { type: 'word-text', text: [...word].map(char => char.normalize('NFD')).join(' ') })
        }
        assert.equal(wordTrace.getPublicView(game).result, undefined)
        game = wordTrace.onTimeout(game)
        assert.equal(game.result?.word, word)
        assert.equal(game.result?.entries.filter(row => row.points === reward).length, 2)
      }
      const last = round === 2 && turn === players.length - 1
      assert.equal(wordTrace.getProgress(game).hasNextRound, !last)
      if (!last) game = wordTrace.nextRound(game)
    }
    assert.equal(setters.size, players.length)
  }
})

test('a 95% clue immediately starts guessing and ten lower clues trigger an automatic hint', () => {
  const threshold = { word: '서리', term: '성에' }
  const order = [threshold.word, ...dossiers.filter(file => file.word !== threshold.word).slice(0, 14).map(file => file.word)]
  let game = wordTrace.init(players, { ...config, singleTurn: true, wordOrder: order }, 49)
  game = wordTrace.onPlayerAction(game, 'a', { type: 'word-envelope', envelope: 0 }, 0)
  game = wordTrace.onTimeout(game)
  game = wordTrace.onPlayerAction(game, 'a', { type: 'word-select', word: threshold.word }, 0)
  assert.throws(() => wordTrace.onPlayerAction(game, 'b', { type: 'word-clue', text: threshold.term }, 0), /출제자가/)
  game = wordTrace.onPlayerAction(game, 'a', { type: 'word-clue', text: '사과' }, 0)
  assert.equal(game.stage, 'hints')
  game = wordTrace.onPlayerAction(game, 'a', { type: 'word-clue', text: threshold.term }, 0)
  assert.equal(game.stage, 'guess')
  assert.deepEqual(wordTrace.getPublicView(game).hints, ['사과', threshold.term])
  assert.equal(wordTrace.getPublicView(game).hintCutoff, true)
  assert.deepEqual(wordTrace.getPublicView(game).semanticHints, wordTrace.getPlayerView(game, 'b').semanticHints)
  assert.throws(() => wordTrace.onPlayerAction(game, 'a', { type: 'word-clue', text: '사과' }, 0), /출제자는/)
  game = wordTrace.nextRound(wordTrace.onTimeout(game))
  const lower = dossiers.map(file => file.word).filter(word => word !== threshold.word
    && (lookupGuessCosine(threshold.word, word) ?? 1) < 0.95).slice(0, 10)
  assert.equal(lower.length, 10)
  for (const text of lower) {
    game = wordTrace.onPlayerAction(game, 'a', { type: 'word-clue', text }, 0)
  }
  assert.equal(game.stage, 'guess')
  assert.equal(game.hints.filter(hint => hint.attempt === 2 && !hint.automatic).length, 10)
  assert.equal(game.hints.at(-1)?.automatic, true)
})

test('twelve seats still get five distinct words per envelope', () => {
  const seats = Array.from({ length: 12 }, (_, index) => ({ id: String(index), tokens: 0 }))
  const game = wordTrace.init(seats, config, 501)
  assert.equal(game.envelopes.length, 12)
  assert.ok(game.envelopes.every(envelope => new Set(envelope).size === 5))
})

test('fence standings favor terrain over submission time and share equal ranks', () => {
  const original = fenceworks.init(players, config, 451)
  const board: FenceBoard = { size: 4, budget: 8, terrain: [
    'beacon', 'supply', 'field', 'field', 'field', 'waste', 'field', 'field',
    'field', 'field', 'field', 'field', 'field', 'field', 'field', 'beacon',
  ], singleLoop: true, singleAttempt: true }
  let game = { ...original, puzzle: board }
  game = fenceworks.onPlayerAction(game, 'a', { type: 'fence', edges: around(4, 3, 3) }, 100)
  game = fenceworks.onPlayerAction(game, 'b', { type: 'fence', edges: [0, 1, 4, 5, 20, 22] }, 300)
  game = fenceworks.onPlayerAction(game, 'c', { type: 'fence', edges: around(4, 0, 0) }, 500)
  game = fenceworks.onTimeout(game)
  const result = fenceworks.getPublicView(game).result!
  assert.deepEqual(result.entries.map(({ playerId, points, rank }) => [playerId, points, rank]), [
    ['b', 6, 1], ['a', 4, 2], ['c', 4, 2],
  ])
  assert.deepEqual(fenceworks.getResult(game).ranking.map(({ elapsedMs }) => elapsedMs), [0, 0, 0])
})
