import { z } from 'zod'
import dossiers from './word-dossiers.json'
import { closestWord, isDictionaryWord, lookupGuessCosine } from './word-dictionary'
import { wordCosine } from './word-embeddings'
import { gridOptions, hintSchema, passSchema, wordSchema, wordTextSchema, wordTurnSchema, type Difficulty, type WordStage, type WordView } from '../protocol'
import { random, shuffled } from './random'
import type { DevilGame } from './plugin'
import { scoredChallenge, scoreRanking } from './scored-challenge'

type WordAction = z.infer<typeof hintSchema> | z.infer<typeof wordSchema> | z.infer<typeof wordTextSchema>
type Clues = readonly string[]
interface File {
  category: string
  word: string
  alternatives: readonly string[]
  clues: Clues
  terms: readonly string[]
}
const files: readonly File[] = dossiers
const filesByWord = new Map(files.map(file => [file.word, file]))
export const wordEnvelopeSize = 5
const optionsSchema = gridOptions.extend({ wordOrder: z.array(z.string()).optional(), singleTurn: z.boolean().optional() })

export function drawWordProblems(history: readonly string[], count: number, seed: number) {
  const rng = random(seed ^ 0x351cfb21)
  let used = history.filter(word => filesByWord.has(word))
  const wordOrder: string[] = []
  const withinDeal = count <= files.length
  for (let index = 0; index < count; index++) {
    const envelopeStart = Math.floor(index / wordEnvelopeSize) * wordEnvelopeSize
    const exclude = wordOrder.slice(withinDeal ? 0 : envelopeStart)
    let available = files.filter(file => !used.includes(file.word) && !exclude.includes(file.word))
    if (!available.length) {
      const last = used.at(-1)
      available = files.filter(file => file.word !== last && !exclude.includes(file.word))
      if (!available.length) available = files.filter(file => !exclude.includes(file.word))
      used = []
    }
    const word = available[Math.floor(rng() * available.length)].word
    wordOrder.push(word)
    used.push(word)
  }
  return { wordOrder, used }
}

interface Dossier { category: string; words: string[]; answer: number; clues: Clues; terms?: readonly string[]; directInput?: boolean; dictionaryAnswers?: boolean; publicHints?: boolean }
function generateDossier(seed: number, difficulty: Difficulty, round = 1, selected?: string): Dossier {
  const deck = shuffled(files, random(seed ^ 0x351cfb21))
  const file = (selected ? filesByWord.get(selected) : undefined) ?? deck[(round - 1) % deck.length]
  const rng = random((seed + round * 7919) ^ 0x351cfb21)
  const count = { easy: 4, standard: 5, hard: 6 }[difficulty]
  const words = shuffled([file.word, ...shuffled(file.alternatives, rng).slice(0, count - 1)], rng)
  return { category: file.category, words, answer: words.indexOf(file.word), clues: file.clues,
    terms: file.terms, directInput: true, dictionaryAnswers: true, publicHints: true }
}
const points = (dossier: Dossier, opened: number) => dossier.directInput ? 1 : 7 - 2 * opened
const normalized = (text: string) => text.normalize('NFC').replace(/\s+/gu, '')
function guess(dossier: Dossier, action?: WordAction) {
  if (action?.type === 'word-guess') return dossier.words[action.candidate]
  if (action?.type === 'word-text') return action.text
}
function answerAt(dossier: Dossier, candidate: number): WordAction {
  return dossier.directInput ? { type: 'word-text', text: dossier.words[candidate] } : { type: 'word-guess', candidate }
}
export const legacyWordTrace = scoredChallenge<Dossier, WordAction, WordView, number, z.infer<typeof optionsSchema>>({
  id: 'word-trace',
  options: optionsSchema,
  actions: z.discriminatedUnion('type', [wordSchema, wordTextSchema, hintSchema, passSchema]),
  generate: generateDossier,
  generateRound: (seed, round, difficulty, options) => generateDossier(seed, difficulty, round, options.wordOrder?.[round - 1]),
  sharedTrack: dossier => Boolean(dossier.publicHints),
  progression: {
    init: () => 1,
    step(dossier, opened, action) {
      if (action.type === 'word-hint') {
        if (opened >= dossier.clues.length) throw new Error('모든 단서를 이미 열었습니다.')
        return { track: opened + 1, locked: false }
      }
      if (dossier.directInput) {
        if (action.type !== 'word-text' || !normalized(action.text)) throw new Error('추리한 단어를 직접 입력하세요.')
        if (dossier.dictionaryAnswers && !isDictionaryWord(normalized(action.text))) throw new Error('게임 사전에 있는 명사를 입력하세요.')
      } else if (action.type !== 'word-guess' || action.candidate >= dossier.words.length) {
        throw new Error('공개된 후보에서 단어를 골라 주세요.')
      }
      return { track: opened, locked: true }
    },
    score(dossier, opened, answer) {
      const submitted = guess(dossier, answer)
      return submitted && normalized(submitted) === normalized(dossier.words[dossier.answer]) ? points(dossier, opened) : 0
    },
  },
  bot(dossier, seed, level, opened = 1) {
    const rng = random(seed + opened * 997)
    const odds = { easy: 0.39, standard: 0.58, hard: 0.65 }[level] + (opened - 1) * 0.16
    if (rng() < odds) return answerAt(dossier, dossier.answer)
    if (opened < 3 && rng() > 0.18) return { type: 'word-hint' }
    if (dossier.dictionaryAnswers) {
      const alternatives = dossier.words.filter((word, index) => index !== dossier.answer && isDictionaryWord(word))
      const wrong = alternatives[Math.floor(rng() * alternatives.length)]
      return wrong === undefined ? { type: 'pass' } : answerAt(dossier, dossier.words.indexOf(wrong))
    }
    return answerAt(dossier, (dossier.answer + 1 + Math.floor(rng() * (dossier.words.length - 1))) % dossier.words.length)
  },
  view(dossier, { track = 1, tracks, revealed, ...context }) {
    const hidden = dossier.words[dossier.answer]
    const terms = dossier.terms ?? filesByWord.get(hidden)?.terms
    return {
      ...context, kind: 'word-trace', category: dossier.publicHints ? undefined : dossier.category, directInput: dossier.directInput,
      dictionaryAnswers: dossier.dictionaryAnswers, publicHints: dossier.publicHints,
      words: dossier.directInput ? [] : dossier.words, hints: dossier.clues.slice(0, track),
      semanticHints: terms?.slice(0, track).map(term => ({ term, cosine: wordCosine(hidden, term) })),
      reward: points(dossier, track), openedByPlayer: tracks,
      result: revealed ? { word: hidden, explanation: dossier.clues[2],
        entries: revealed.map(row => {
          const submitted = guess(dossier, row.answer)
          return { playerId: row.playerId, points: row.points, hintCount: row.track ?? 1, guess: submitted,
            cosine: submitted ? lookupGuessCosine(hidden, normalized(submitted)) : undefined }
        }),
      } : undefined,
    }
  },
})

type WordOptions = z.infer<typeof optionsSchema>
type Guess = z.infer<typeof wordTextSchema>
type Pass = z.infer<typeof passSchema>
type WordMove = WordAction | Pass
interface WordMatch {
  players: string[]
  options: WordOptions
  seed: number
  round: number
  turn: number
  attempt: number
  opened: number
  puzzle: Dossier
  scores: Record<string, number>
  entries: Record<string, Guess | Pass>
  result?: NonNullable<WordView['result']>
}

const hintThreshold = 0.95
const maxAttempts = 3
const turnCount = (state: WordMatch) => state.options.singleTurn ? 1 : state.players.length
const setter = (state: WordMatch) => state.players[state.turn - 1]
const multiplier = (state: WordMatch) => state.round === 2 ? 2 : 1
const hiddenWord = (state: WordMatch) => state.puzzle.words[state.puzzle.answer]
const visibleHints = (state: WordMatch) => state.puzzle.terms?.slice(0, state.opened)
  .map(term => ({ term, cosine: wordCosine(hiddenWord(state), term) }))
const cutoff = (state: WordMatch) => visibleHints(state)?.some(hint => hint.cosine >= hintThreshold) ?? false
const hintsLeft = (state: WordMatch) => cutoff(state) ? 0 : state.puzzle.clues.length - state.opened
const submitted = (state: WordMatch) => [setter(state), ...Object.keys(state.entries)]
const hasNext = (state: WordMatch) => state.result?.word === undefined || state.turn < turnCount(state) || state.round < state.options.rounds

function startTurn(state: WordMatch, round: number, turn: number): WordMatch {
  const index = (round - 1) * turnCount(state) + turn
  return {
    ...state, round, turn, attempt: 1, opened: 1, entries: {}, result: undefined,
    puzzle: generateDossier(state.seed, state.options.difficulty, index, state.options.wordOrder?.[index - 1]),
  }
}

function projectMatch(state: WordMatch, id?: string, full = false): WordView {
  return {
    kind: 'word-trace', round: state.round, rounds: state.options.rounds, turn: state.turn, turns: turnCount(state),
    setter: setter(state), attempt: state.attempt, hintsLeft: hintsLeft(state), hintCutoff: cutoff(state),
    scores: state.scores, status: state.result ? 'revealed' : 'open',
    hasNextRound: hasNext(state), submitted: Object.keys(state.entries),
    eligible: id !== undefined && id !== setter(state) && state.players.includes(id),
    mine: id === undefined ? undefined : state.entries[id], submissions: full ? state.entries : undefined,
    directInput: true, dictionaryAnswers: true, publicHints: true, words: [],
    hints: state.puzzle.clues.slice(0, state.opened), semanticHints: visibleHints(state),
    reward: multiplier(state), result: state.result,
  }
}

export const stagedWordTrace: DevilGame<WordMatch, WordOptions, WordMove, WordView> = {
  id: legacyWordTrace.id, name: legacyWordTrace.name, ruleSlides: legacyWordTrace.ruleSlides,
  minPlayers: legacyWordTrace.minPlayers, maxPlayers: legacyWordTrace.maxPlayers,
  options: optionsSchema, actions: legacyWordTrace.actions,
  init(players, options, seed) {
    const ids = players.map(player => player.id)
    return {
      players: ids, options, seed, round: 1, turn: 1, attempt: 1, opened: 1, entries: {},
      scores: Object.fromEntries(ids.map(id => [id, 0])),
      puzzle: generateDossier(seed, options.difficulty, 1, options.wordOrder?.[0]),
    }
  },
  onPlayerAction(state, id, action) {
    if (state.result || !state.players.includes(id)) throw new Error('지금 경기에서 제출할 수 없습니다.')
    if (action.type === 'word-hint') {
      if (id !== setter(state)) throw new Error('이번 출제자만 단서를 열 수 있습니다.')
      if (cutoff(state)) throw new Error('유사도 95%에 도달해 단서 공개가 끝났습니다.')
      if (!hintsLeft(state)) throw new Error('모든 단서를 이미 열었습니다.')
      return { ...state, opened: state.opened + 1 }
    }
    if (id === setter(state)) throw new Error('출제 차례에는 정답을 제출할 수 없습니다.')
    if (state.entries[id]) throw new Error('이미 제출했습니다.')
    if (action.type !== 'pass') {
      if (action.type !== 'word-text') throw new Error('추리한 단어를 직접 입력하세요.')
      if (!isDictionaryWord(normalized(action.text))) throw new Error('게임 사전에 있는 명사를 입력하세요.')
    }
    return { ...state, entries: { ...state.entries, [id]: action } }
  },
  onTimeout(state) {
    if (state.result) return state
    const word = hiddenWord(state)
    const correct = state.players.filter(id => {
      const answer = state.entries[id]
      return answer?.type === 'word-text' && normalized(answer.text) === word
    })
    const finished = correct.length > 0 || state.attempt === maxAttempts
    const scores = { ...state.scores }
    const entries = state.players.map(playerId => {
      const answer = state.entries[playerId]
      const text = answer?.type === 'word-text' ? answer.text : undefined
      const points = multiplier(state) * (correct.includes(playerId) ? 1
        : playerId === setter(state) && !correct.length ? state.attempt : 0)
      scores[playerId] += points
      return { playerId, points, hintCount: state.opened, guess: text,
        cosine: finished && text ? lookupGuessCosine(word, normalized(text)) : undefined }
    })
    return { ...state, scores, result: {
      word: finished ? word : undefined,
      explanation: finished ? state.puzzle.clues[2] : undefined,
      entries,
    } }
  },
  nextRound(state) {
    if (!state.result || !hasNext(state)) throw new Error('다음 문제를 열 수 없습니다.')
    if (!state.result.word) return {
      ...state, attempt: state.attempt + 1, opened: state.opened + Number(hintsLeft(state) > 0),
      entries: {}, result: undefined,
    }
    if (state.turn < turnCount(state)) return startTurn(state, state.round, state.turn + 1)
    return startTurn(state, state.round + 1, 1)
  },
  restartRound(state) {
    if (state.result) throw new Error('판정이 끝난 문제는 재시작할 수 없습니다.')
    return { ...state, entries: {} }
  },
  invalidate(state, id) {
    if (state.result || !state.entries[id]) throw new Error('무효 처리할 제출이 없습니다.')
    const entries = { ...state.entries }
    delete entries[id]
    return { ...state, entries }
  },
  getProgress: state => ({ round: state.round, rounds: state.options.rounds, revealed: Boolean(state.result),
    hasNextRound: hasNext(state), submitted: submitted(state) }),
  getPublicView: projectMatch,
  getPlayerView: (state, id) => projectMatch(state, id),
  getHostView: (state, { full }) => projectMatch(state, undefined, full),
  getResult: state => scoreRanking(state.players, state.scores),
  botPolicy(state, id, level) {
    let salt = 0
    for (const char of id) salt = (31 * salt + char.charCodeAt(0)) | 0
    const rng = random(state.seed + state.round * 3571 + state.turn * 7919 + state.attempt * 1619 + salt)
    const odds = { easy: 0.39, standard: 0.58, hard: 0.65 }[level] + (state.opened - 1) * 0.12
    if (rng() < odds) return { type: 'word-text', text: hiddenWord(state) }
    const alternatives = state.puzzle.words.filter(word => word !== hiddenWord(state) && isDictionaryWord(word))
    const text = alternatives[Math.floor(rng() * alternatives.length)]
    return text ? { type: 'word-text', text } : { type: 'pass' }
  },
}

type EnvelopeMove = z.infer<typeof wordTurnSchema> | Guess | Pass
type PublicHint = NonNullable<WordView['semanticHints']>[number]
interface EnvelopeMatch {
  players: string[]
  options: WordOptions
  seed: number
  round: number
  turn: number
  attempt: number
  stage: WordStage
  envelopes: string[][]
  owners: Record<string, number>
  chosen: Record<string, string>
  used: Record<string, string[]>
  hints: PublicHint[]
  hintCutoff: boolean
  scores: Record<string, number>
  entries: Record<string, Guess | Pass>
  result?: NonNullable<WordView['result']>
}

const hintLimit = 10
const turnOrder = (state: EnvelopeMatch) => state.options.singleTurn ? state.players.slice(0, 1) : state.players
const currentSetter = (state: EnvelopeMatch) => state.players[state.turn - 1]
const roundMultiplier = (state: EnvelopeMatch) => state.round === 2 ? 2 : 1
const availableWords = (state: EnvelopeMatch, id: string) =>
  (state.envelopes[state.owners[id]] ?? []).filter(word => !state.used[id]?.includes(word))
const activeWord = (state: EnvelopeMatch) => state.chosen[currentSetter(state)]
const moreTurns = (state: EnvelopeMatch) =>
  !state.result?.word || state.turn < turnOrder(state).length || state.round < state.options.rounds
const attemptHints = (state: EnvelopeMatch) => state.hints.filter(hint => hint.attempt === state.attempt)

function beginHints(state: EnvelopeMatch, turn: number, attempt = 1): EnvelopeMatch {
  return { ...state, stage: 'hints', turn, attempt, result: undefined, entries: {},
    hints: attempt === 1 ? [] : state.hints, hintCutoff: false }
}

function beginGuess(state: EnvelopeMatch): EnvelopeMatch {
  if (state.hintCutoff) return { ...state, stage: 'guess' }
  const best = closestWord(activeWord(state), new Set(state.hints.map(hint => hint.term)))
  return { ...state, stage: 'guess', hints: best
    ? [...state.hints, { ...best, attempt: state.attempt, automatic: true }] : state.hints }
}

function projectEnvelopeMatch(state: EnvelopeMatch, id?: string, full = false): WordView {
  const index = id === undefined ? undefined : state.owners[id]
  const selecting = state.stage === 'envelopes' || state.stage === 'select-word'
  const setterId = currentSetter(state)
  return {
    kind: 'word-trace', stage: state.stage, round: state.round, rounds: state.options.rounds,
    turn: state.turn, turns: turnOrder(state).length, setter: selecting ? undefined : setterId, attempt: state.attempt,
    envelopes: state.stage === 'envelopes' ? state.envelopes.map((_, envelope) => ({
      index: envelope, owner: state.players.find(player => state.owners[player] === envelope),
    })) : undefined,
    myEnvelope: id === undefined || index === undefined || !selecting ? undefined : {
      index, words: state.envelopes[index].map(text => ({ text, used: state.used[id]?.includes(text) ?? false })),
      selected: state.chosen[id],
    },
    secretWord: !selecting && id === setterId ? activeWord(state) : undefined,
    hintLimit, hintsLeft: Math.max(0, hintLimit - attemptHints(state).length), hintCutoff: state.hintCutoff,
    scores: state.scores, status: state.result ? 'revealed' : 'open', hasNextRound: moreTurns(state),
    submitted: state.stage === 'envelopes' ? Object.keys(state.owners)
      : state.stage === 'select-word' ? Object.keys(state.chosen) : Object.keys(state.entries),
    eligible: id !== undefined && state.players.includes(id) && (state.stage === 'select-word' ? turnOrder(state).includes(id)
      : state.stage !== 'guess' || id !== setterId),
    mine: id === undefined ? undefined : state.entries[id], submissions: full ? state.entries : undefined,
    directInput: true, dictionaryAnswers: true, publicHints: true, words: [],
    hints: state.hints.map(hint => hint.term), semanticHints: state.hints,
    reward: roundMultiplier(state), result: state.result,
  }
}

export const wordTrace: DevilGame<EnvelopeMatch, WordOptions, EnvelopeMove, WordView> = {
  id: stagedWordTrace.id, name: stagedWordTrace.name, ruleSlides: stagedWordTrace.ruleSlides,
  minPlayers: stagedWordTrace.minPlayers, maxPlayers: stagedWordTrace.maxPlayers,
  options: optionsSchema, actions: z.discriminatedUnion('type', [wordTurnSchema, wordTextSchema, passSchema]),
  init(players, options, seed) {
    const ids = players.map(player => player.id)
    const order = options.singleTurn ? ids : shuffled(ids, random(seed ^ 0x3e8b8e0d))
    const size = wordEnvelopeSize
    const count = size * ids.length
    const words = options.wordOrder?.length === count ? options.wordOrder : drawWordProblems([], count, seed).wordOrder
    return {
      players: order, options: { ...options, rounds: Math.min(2, options.rounds) }, seed, round: 1, turn: 1, attempt: 1,
      stage: 'envelopes', envelopes: ids.map((_, index) => words.slice(index * size, (index + 1) * size)),
      owners: {}, chosen: {}, used: {}, hints: [], hintCutoff: false, entries: {},
      scores: Object.fromEntries(ids.map(id => [id, 0])),
    }
  },
  onPlayerAction(state, id, action) {
    if (state.result || !state.players.includes(id)) throw new Error('지금은 제출할 수 없습니다.')
    switch (state.stage) {
      case 'envelopes': {
        if (action.type !== 'word-envelope') throw new Error('번호를 눌러 봉투를 먼저 고르세요.')
        if (state.owners[id] !== undefined) throw new Error('이미 봉투를 골랐습니다.')
        if (!state.envelopes[action.envelope] || Object.values(state.owners).includes(action.envelope)) throw new Error('이미 선택된 봉투입니다. 다른 봉투를 고르세요.')
        const owners = { ...state.owners, [id]: action.envelope }
        return { ...state, owners, stage: Object.keys(owners).length === state.players.length ? 'select-word' : state.stage }
      }
      case 'select-word': {
        if (action.type !== 'word-select' || !turnOrder(state).includes(id)) throw new Error('지금은 출제 단어를 고르는 단계입니다.')
        if (state.chosen[id]) throw new Error('이미 출제 단어를 확정했습니다.')
        if (!availableWords(state, id).includes(action.word)) throw new Error('봉투에서 아직 사용하지 않은 단어를 고르세요.')
        const chosen = { ...state.chosen, [id]: action.word }
        const used = { ...state.used, [id]: [...(state.used[id] ?? []), action.word] }
        const next = { ...state, chosen, used }
        return turnOrder(next).every(player => chosen[player]) ? beginHints(next, 1) : next
      }
      case 'hints': {
        if (action.type !== 'word-clue' || id !== currentSetter(state)) throw new Error('지금은 출제자가 힌트를 제시하는 단계입니다.')
        const term = normalized(action.text)
        const word = activeWord(state)
        if (term === word) throw new Error('정답 자체는 힌트로 사용할 수 없습니다.')
        if (state.hints.some(hint => hint.term === term)) throw new Error('이미 공개한 힌트입니다.')
        const cosine = lookupGuessCosine(word, term)
        if (cosine === undefined) throw new Error('게임 사전에 있는 명사를 입력하세요.')
        const hints = [...state.hints, { term, cosine, attempt: state.attempt }]
        const hintCutoff = cosine >= hintThreshold
        const next = { ...state, hints, hintCutoff }
        return hintCutoff || attemptHints(next).length >= hintLimit ? beginGuess(next) : next
      }
      case 'guess': {
        if (id === currentSetter(state)) throw new Error('출제자는 정답을 제출할 수 없습니다.')
        if (state.entries[id]) throw new Error('이미 제출했습니다.')
        if (action.type !== 'word-text' && action.type !== 'pass') throw new Error('지금은 정답을 제출하는 단계입니다.')
        if (action.type === 'word-text' && !isDictionaryWord(normalized(action.text))) throw new Error('게임 사전에 있는 명사를 입력하세요.')
        return { ...state, entries: { ...state.entries, [id]: action } }
      }
    }
  },
  onTimeout(state) {
    if (state.result) return state
    if (state.stage === 'envelopes') {
      const owners = { ...state.owners }
      const free = state.envelopes.map((_, index) => index).filter(index => !Object.values(owners).includes(index))
      state.players.filter(id => owners[id] === undefined).forEach((id, index) => { owners[id] = free[index] })
      return { ...state, owners, stage: 'select-word' }
    }
    if (state.stage === 'select-word') {
      let next = state
      for (const id of turnOrder(state)) {
        if (!next.chosen[id]) next = wordTrace.onPlayerAction(next, id, { type: 'word-select', word: availableWords(next, id)[0] }, 0)
      }
      return next
    }
    if (state.stage === 'hints') return beginGuess(state)
    const word = activeWord(state)
    const correct = state.players.filter(id => {
      const answer = state.entries[id]
      return answer?.type === 'word-text' && normalized(answer.text) === word
    })
    const finished = correct.length > 0 || state.attempt === maxAttempts
    const scores = { ...state.scores }
    const entries = state.players.map(playerId => {
      const answer = state.entries[playerId]
      const guess = answer?.type === 'word-text' ? answer.text : undefined
      const points = roundMultiplier(state) * (correct.includes(playerId) ? 1
        : playerId === currentSetter(state) && !correct.length ? state.attempt : 0)
      scores[playerId] += points
      return { playerId, points, guess, hintCount: state.hints.length,
        cosine: finished && guess ? lookupGuessCosine(word, normalized(guess)) : undefined }
    })
    return { ...state, scores, result: { word: finished ? word : undefined, entries } }
  },
  nextRound(state) {
    if (!state.result || !moreTurns(state)) throw new Error('다음 차례를 열 수 없습니다.')
    if (!state.result.word) return beginHints(state, state.turn, state.attempt + 1)
    if (state.turn < turnOrder(state).length) return beginHints(state, state.turn + 1)
    return { ...state, players: shuffled(state.players, random(state.seed ^ 0x73a34b21)),
      stage: 'select-word', round: state.round + 1, turn: 1, attempt: 1,
      chosen: {}, entries: {}, result: undefined, hints: [], hintCutoff: false }
  },
  restartRound(state) {
    if (state.result) throw new Error('판정이 끝난 차례는 재시작할 수 없습니다.')
    return { ...state, entries: {} }
  },
  invalidate(state, id) {
    if (state.result || !state.entries[id]) throw new Error('무효 처리할 제출이 없습니다.')
    const entries = { ...state.entries }
    delete entries[id]
    return { ...state, entries }
  },
  getProgress: state => ({
    stage: state.stage, stageMs: state.stage === 'hints' ? 120_000 : state.stage === 'guess' ? 30_000 : undefined,
    round: state.round, rounds: state.options.rounds, revealed: Boolean(state.result),
    hasNextRound: moreTurns(state), submitted: state.stage === 'guess' ? [currentSetter(state), ...Object.keys(state.entries)] : [],
  }),
  getPublicView: projectEnvelopeMatch,
  getPlayerView: (state, id) => projectEnvelopeMatch(state, id),
  getHostView: (state, { full }) => projectEnvelopeMatch(state, undefined, full),
  getResult: state => scoreRanking(state.players, state.scores),
  canBotAct(state, id) {
    switch (state.stage) {
      case 'envelopes': return state.owners[id] === undefined
      case 'select-word': return turnOrder(state).includes(id) && !state.chosen[id]
      case 'hints': return id === currentSetter(state)
      case 'guess': return id !== currentSetter(state) && !state.entries[id]
    }
  },
  botPolicy(state, id, level) {
    const word = activeWord(state)
    switch (state.stage) {
      case 'envelopes': return { type: 'word-envelope', envelope: state.envelopes.findIndex((_, index) => !Object.values(state.owners).includes(index)) }
      case 'select-word': return { type: 'word-select', word: availableWords(state, id)[0] }
      case 'hints': {
        const excluded = new Set(state.hints.map(hint => hint.term))
        const clue = filesByWord.get(word)?.terms.find(term => !excluded.has(term) && isDictionaryWord(term))
          ?? closestWord(word, excluded)?.term
        return clue ? { type: 'word-clue', text: clue } : { type: 'pass' }
      }
      case 'guess': {
        const rng = random(state.seed + state.turn * 9127 + state.round * 3571 + state.attempt * 1619 + id.charCodeAt(0) * 997)
        const odds = { easy: 0.4, standard: 0.58, hard: 0.7 }[level] + (state.attempt - 1) * 0.1
        if (rng() < odds) return { type: 'word-text', text: word }
        const wrong = filesByWord.get(word)?.alternatives.find(term => isDictionaryWord(term))
        return wrong ? { type: 'word-text', text: wrong } : { type: 'pass' }
      }
    }
  },
}
