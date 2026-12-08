import { z } from 'zod'
import { claimSchema, passSchema, boardSelection, gridOptions, type Board, type ClaimResult, type Difficulty, type Episode, type GameAction, type PuzzleView, type Rect } from '../protocol'
import { random } from './random'
import { games } from '../protocol/catalog'
import type { DevilGame, GamePlayer } from './plugin'

type Options = Episode['options']
type GridAction = Extract<GameAction, { type: 'claim' | 'pass' }>
type Score = { area: number; wins: number; spent: number; elapsedMs: number }
interface Entry { action: GridAction; elapsedMs: number }
export interface GridState {
  board: Board
  options: Options
  seed: number
  round: number
  balances: Record<string, number>
  scores: Record<string, Score>
  entries: Record<string, Entry>
  claims?: ClaimResult[]
}

function rectangles(board: Board) {
  const matches: { rect: Rect; area: number }[] = []
  for (let a = 0; a < board.values.length; a++) {
    for (let b = a; b < board.values.length; b++) {
      if (a % board.size > b % board.size) continue
      const rect: Rect = [a, b]
      const { total, area, sealed } = boardSelection(board, rect)
      if (!sealed && area >= 2 && area <= board.limit && total === board.target) matches.push({ rect, area })
    }
  }
  return matches
}

export function createBoard(seed: number, level: Difficulty): Board {
  const rng = random(seed)
  const size = { easy: 4, standard: 5, hard: 6 }[level]
  const limit = { easy: 8, standard: 8, hard: 9 }[level]
  const max = level === 'hard' ? 8 : 6
  const values = Array.from({ length: size * size }, () => Math.floor(rng() * (max + 1)))
  const sealed = level === 'hard' ? [Math.floor(rng() * size), size * (size - 1) + Math.floor(rng() * size)] : undefined
  const board = { size, values, target: 0, limit, sealed }
  // Choose from reachable sums with competing claim sizes whenever the board offers one.
  const totals = new Map<number, number[]>()
  for (let a = 0; a < values.length; a++) {
    for (let b = a; b < values.length; b++) {
      if (a % size > b % size) continue
      const { total, area, sealed } = boardSelection(board, [a, b])
      if (!sealed && total > 0 && area >= 2 && area <= limit) totals.set(total, [...(totals.get(total) ?? []), area])
    }
  }
  const eligible = [...totals].filter(([, areas]) => areas.length >= 3 && new Set(areas).size > 1)
  const preferred = eligible.filter(([target]) => target >= size + 2 && target <= size * 4)
  const choices = preferred.length ? preferred : eligible.length ? eligible : [...totals]
  if (!choices.length) return { ...board, values: values.map(() => 1), target: size }
  return { ...board, target: choices[Math.floor(rng() * choices.length)][0] }
}

function onTimeout(state: GridState): GridState {
  if (state.claims) return state
  const rankedClaims = new Map<string, { bid: number; indices: number[] }>()
  const claims: ClaimResult[] = Object.keys(state.balances).map(playerId => {
    const action = state.entries[playerId]?.action
    if (!action || action.type === 'pass') return { playerId, verdict: 'pass', bid: 0, total: 0, area: 0 }
    const { area, total } = boardSelection(state.board, action.rect)
    return { playerId, rect: action.rect, bid: action.bid, total, area, verdict: total === state.board.target ? 'won' : 'invalid' }
  })
  claims.forEach((claim, index) => {
    if (claim.verdict !== 'won' || !claim.rect) return
    const { key } = boardSelection(state.board, claim.rect)
    const incumbent = rankedClaims.get(key)
    if (!incumbent || claim.bid > incumbent.bid) rankedClaims.set(key, { bid: claim.bid, indices: [index] })
    else if (claim.bid === incumbent.bid) incumbent.indices.push(index)
  })
  const winners = new Set([...rankedClaims.values()].flatMap(({ indices }) => indices))
  const scores = { ...state.scores }
  const balances = { ...state.balances }
  claims.forEach((claim, index) => {
    if (claim.verdict === 'won' && !winners.has(index)) claim.verdict = 'outbid'
    const previous = scores[claim.playerId]
    const won = claim.verdict === 'won'
    scores[claim.playerId] = {
      area: previous.area + (won ? claim.area : 0),
      wins: previous.wins + Number(won),
      spent: previous.spent + claim.bid,
      elapsedMs: previous.elapsedMs + (won ? state.entries[claim.playerId].elapsedMs : 0),
    }
    balances[claim.playerId] -= claim.bid
  })
  return { ...state, scores, balances, claims }
}

function publicView(state: GridState): PuzzleView {
  return {
    kind: 'grid-auction', board: state.board, round: state.round, rounds: state.options.rounds,
    status: state.claims ? 'revealed' : 'open',
    submitted: Object.keys(state.entries), claims: state.claims,
    scores: Object.fromEntries(Object.entries(state.scores).map(([id, score]) => [id, score.area])),
  }
}

export const gridAuction: DevilGame<GridState, Options, GridAction, PuzzleView> = {
  id: 'grid-auction',
  name: '격자 경매',
  minPlayers: 2,
  maxPlayers: 12,
  options: gridOptions,
  actions: z.discriminatedUnion('type', [claimSchema, passSchema]),
  tokenLimit: 2,
  ruleSlides: games['grid-auction'].slides,
  init(players: GamePlayer[], options, seed) {
    return {
      options, seed, round: 1, board: createBoard(seed, options.difficulty), entries: {},
      balances: Object.fromEntries(players.map(({ id, tokens }) => [id, 6 + Math.min(2, tokens)])),
      scores: Object.fromEntries(players.map(({ id }) => [id, { area: 0, wins: 0, spent: 0, elapsedMs: 0 }])),
    }
  },
  onPlayerAction(state, playerId, action, elapsedMs) {
    if (state.claims || !Object.hasOwn(state.balances, playerId)) throw new Error('이번 문제에 참여할 수 없습니다.')
    if (state.entries[playerId]) throw new Error('이미 제출했습니다.')
    if (action.type === 'claim') {
      const { rect, bid } = action
      if (rect.some(cell => cell >= state.board.values.length)) throw new Error('격자 범위를 벗어났습니다.')
      const { area, sealed } = boardSelection(state.board, rect)
      if (sealed) throw new Error('봉인 칸이 포함된 영역은 입찰할 수 없습니다.')
      if (area < 2 || area > state.board.limit) throw new Error('영역 크기를 확인하세요.')
      if (bid > state.balances[playerId]) throw new Error('사용할 수 있는 칩이 부족합니다.')
    }
    return { ...state, entries: { ...state.entries, [playerId]: { action, elapsedMs } } }
  },
  onTimeout,
  nextRound(state) {
    if (!state.claims || state.round >= state.options.rounds) throw new Error('다음 문제를 열 수 없습니다.')
    const round = state.round + 1
    return { ...state, round, board: createBoard(state.seed + round * 7919, state.options.difficulty), entries: {}, claims: undefined }
  },
  restartRound(state) {
    if (state.claims) throw new Error('판정된 문제는 다시 시작할 수 없습니다.')
    return { ...state, entries: {} }
  },
  invalidate(state, playerId) {
    if (state.claims || !state.entries[playerId]) throw new Error('무효 처리할 제출이 없습니다.')
    const entries = { ...state.entries }
    delete entries[playerId]
    return { ...state, entries }
  },
  getProgress: state => ({ round: state.round, rounds: state.options.rounds, revealed: Boolean(state.claims), submitted: Object.keys(state.entries) }),
  getPublicView: publicView,
  getPlayerView(state, playerId) {
    return { ...publicView(state), mine: state.entries[playerId]?.action, chips: state.balances[playerId] }
  },
  getHostView(state, { full }) {
    const view = publicView(state)
    if (full) view.submissions = Object.fromEntries(Object.entries(state.entries).map(([id, entry]) => [id, entry.action]))
    return view
  },
  getResult(state) {
    const compare = (a: Score, b: Score) => b.area - a.area || b.wins - a.wins || a.spent - b.spent
    const sorted = Object.entries(state.scores).sort(([, a], [, b]) => compare(a, b))
    let rank = 0
    const ranking = sorted.map(([id, score], index) => {
      if (index === 0 || compare(sorted[index - 1][1], score)) rank = index + 1
      return { id, score: score.area, rank, elapsedMs: score.elapsedMs }
    })
    return { ranking, eliminated: [], resourceChanges: Object.fromEntries(ranking.map(({ id, rank }) => [id, rank === 1 ? 2 : rank === 2 ? 1 : 0])) }
  },
  botPolicy(state, playerId, level) {
    const rng = random(state.seed + state.round * 37 + [...playerId].reduce((sum, char) => sum + char.charCodeAt(0), 0))
    const candidates = rectangles(state.board).sort((a, b) => b.area - a.area)
    if (!candidates.length) return { type: 'pass' }
    const pool = level === 'easy' ? 6 : level === 'standard' ? 3 : 2
    const choice = candidates[Math.floor(rng() * Math.min(pool, candidates.length))]
    return { type: 'claim', rect: choice.rect, bid: Math.min(state.balances[playerId], Math.floor(rng() * (level === 'hard' ? 4 : 3))) }
  },
}

