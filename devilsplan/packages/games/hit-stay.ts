import { z } from 'zod'
import { gridOptions, hitStayMaxPlayers, hitStaySchema, passSchema, type DriveStage, type HitStayView } from '../protocol'
import { games } from '../protocol/catalog'
import type { DevilGame } from './plugin'
import { random, shuffled } from './random'

const optionsSchema = gridOptions.extend({ practice: z.boolean().optional() })
type Options = z.infer<typeof optionsSchema>
type Move = z.infer<typeof hitStaySchema> | z.infer<typeof passSchema>
type Split = NonNullable<HitStayView['result']>['split']

interface Hand {
  initial: number[]
  open?: number
  hits: number[]
  stake: number
  street: number
  folded: boolean
}

interface Match {
  players: string[]
  options: Options
  seed: number
  round: number
  lead: string
  order: string[]
  stage: DriveStage
  turn: number
  pending: string[]
  balances: Record<string, number>
  out: Record<string, number>
  ante: number
  deck: number[]
  limit?: number
  hands: Record<string, Hand>
  target: number
  result?: NonNullable<HitStayView['result']>
}

const deckValues = [...Array<number>(7).fill(-1), ...Array.from({ length: 7 }, (_, index) =>
  Array<number>(7 - index).fill(index + 1)).flat()]
const initialChips = 30
const sum = (hand: Hand) => [...hand.initial, ...hand.hits].reduce((total, value) => total + value, 0)
const contenders = (state: Match) => state.order.filter(id => !state.hands[id].folded)
const clockwise = (players: string[], lead: string) => {
  const index = players.indexOf(lead)
  return [...players.slice(index), ...players.slice(0, index)]
}
const chipCount = (state: Match, id: string) => state.balances[id] - state.hands[id].stake
const cap = (state: Match) => Math.min(...contenders(state).map(id => chipCount(state, id) + state.hands[id].street))
const hasNext = (state: Match) => !state.options.practice && Object.values(state.balances).filter(chips => chips > 0).length > 1

function startHand(state: Match, round: number, lead: string): Match {
  const ante = 1 + Math.floor((round - 1) / 10)
  const order = clockwise(state.players, lead).filter(id => state.balances[id] > 0)
  const hands = Object.fromEntries(order.map(id => [id, {
    initial: [], hits: [], stake: Math.min(ante, state.balances[id]), street: 0, folded: false,
  }]))
  return { ...state, round, lead, order, stage: 'roll', turn: 0, ante, deck: [], limit: undefined, hands, pending: [], target: 0, result: undefined }
}

function deal(state: Match): Match {
  const rng = random((state.seed ^ Math.imul(state.round, 0x9e3779b1)) >>> 0)
  const limit = 5 + Math.floor(rng() * 8)
  const deck = shuffled(deckValues, rng)
  const hands = { ...state.hands }
  for (const id of state.order) hands[id] = { ...hands[id], initial: [] }
  for (let card = 0; card < 3; card++) {
    for (const id of state.order) hands[id].initial.push(deck.pop()!)
  }
  return { ...state, limit, deck, hands, pending: state.order, stage: 'open-card' }
}

function advance(state: Match): Match {
  const remaining = contenders(state)
  if (remaining.length === 1) return { ...state, stage: 'ready', pending: [] }
  if (state.stage === 'draw' && (!state.deck.length || !state.pending.length)) {
    const hands = Object.fromEntries(Object.entries(state.hands).map(([id, hand]) => [id, { ...hand, street: 0 }]))
    return { ...state, hands, stage: 'second-bet', pending: remaining, target: 0 }
  }
  if (state.pending.length) return state
  switch (state.stage) {
    case 'open-card': return { ...state, stage: 'first-bet', pending: remaining }
    case 'first-bet': return { ...state, stage: 'draw', pending: remaining }
    case 'second-bet': return { ...state, stage: 'ready' }
    default: return state
  }
}

function settle(state: Match): Match {
  const remaining = contenders(state)
  const valid = remaining.filter(id => sum(state.hands[id]) <= state.limit!)
  const bestTotal = Math.max(...valid.map(id => sum(state.hands[id])))
  const nearest = valid.filter(id => sum(state.hands[id]) === bestTotal)
  const mostHits = Math.max(...nearest.map(id => state.hands[id].hits.length))
  const winners = remaining.length === 1 || !valid.length ? remaining
    : nearest.filter(id => state.hands[id].hits.length === mostHits)
  const split: Split = winners.length === 1 ? undefined : !valid.length ? 'all-bust' : 'tie'
  const pot = Object.values(state.hands).reduce((total, hand) => total + hand.stake, 0)
  const balances = { ...state.balances }
  const out = { ...state.out }
  const entries = state.players.map(playerId => {
    const hand = state.hands[playerId]
    const index = winners.indexOf(playerId)
    const payout = index < 0 ? 0 : Math.floor(pot / winners.length) + Number(index < pot % winners.length)
    const points = payout - (hand?.stake ?? 0)
    balances[playerId] += points
    const eliminated = Boolean(hand && balances[playerId] === 0)
    if (eliminated) out[playerId] = state.round
    return {
      playerId, points, payout, winner: index >= 0, busted: Boolean(hand && !hand.folded && sum(hand) > state.limit!),
      total: hand && !hand.folded ? sum(hand) : undefined,
    }
  })
  return { ...state, balances, out, result: { split, entries } }
}

function project(state: Match, id?: string, full = false): HitStayView {
  const hand = id ? state.hands[id] : undefined
  const eligible = Boolean(id && (state.stage === 'open-card' ? state.pending.includes(id) : state.pending[0] === id))
  const betting = (state.stage === 'first-bet' || state.stage === 'second-bet') && eligible && hand
    ? { due: state.target - hand.street, current: state.target, cap: cap(state), committed: hand.street } : undefined
  return {
    kind: 'limit-drive', survival: !state.options.practice, stage: state.stage, status: state.result ? 'revealed' : 'open',
    round: state.round, rounds: state.round, submitted: state.stage === 'ready' ? state.players
      : state.stage === 'open-card' ? state.order.filter(playerId => !state.pending.includes(playerId)) : [],
    scores: state.balances, hasNextRound: hasNext(state), result: state.result, remaining: state.deck.length,
    pot: Object.values(state.hands).reduce((total, seat) => total + seat.stake, 0),
    limit: state.limit, ante: state.ante, lead: state.lead, leadSeat: state.players.indexOf(state.lead) + 1, eligible, betting,
    turn: state.stage === 'open-card' ? undefined : state.pending[0],
    hand: hand?.initial.length ? { initial: hand.initial, open: hand.open, hits: hand.hits } : undefined,
    seats: clockwise(state.players, state.lead).map(playerId => {
      const seat = state.hands[playerId]
      return {
        playerId, chips: seat && !state.result ? chipCount(state, playerId) : state.balances[playerId],
        stake: seat?.stake ?? 0, folded: seat?.folded ?? false, outRound: state.out[playerId],
        cards: seat ? [...seat.initial.map((card, i) => full || (state.result && !seat.folded) || i === seat.open ? card : null), ...seat.hits] : [],
      }
    }),
  }
}

const game = games['limit-drive']
export const hitStay: DevilGame<Match, Options, Move, HitStayView> = {
  id: 'limit-drive', name: game.name, ruleSlides: game.slides, minPlayers: 2, maxPlayers: hitStayMaxPlayers,
  options: optionsSchema, actions: z.discriminatedUnion('type', [hitStaySchema, passSchema]),
  init(players, options, seed) {
    if (players.length < 2 || players.length > hitStayMaxPlayers) throw new Error('HIT, STAY는 2–11명으로 진행합니다.')
    const ids = players.map(player => player.id)
    const lead = shuffled(ids, random(seed ^ 0x89fb56ec))[0]
    return {
      players: ids, options, seed, round: 1, lead, order: clockwise(ids, lead), stage: 'lots', turn: 0,
      pending: [], balances: Object.fromEntries(ids.map(id => [id, initialChips])), out: {},
      ante: 1, deck: [], hands: {}, target: 0,
    }
  },
  onPlayerAction(state, id, action) {
    if (state.result || !state.pending.includes(id) || (state.stage !== 'open-card' && state.pending[0] !== id)) {
      throw new Error('지금은 내 차례가 아닙니다.')
    }
    const hand = { ...state.hands[id] }
    const hands = { ...state.hands, [id]: hand }
    let pending = state.pending.filter(playerId => playerId !== id)
    let deck = state.deck
    let target = state.target
    switch (state.stage) {
      case 'open-card':
        if (action.type !== 'drive-open') throw new Error('공개할 기본 카드 한 장을 선택하세요.')
        hand.open = action.card
        break
      case 'first-bet':
      case 'second-bet': {
        if (action.type === 'pass' || (action.type === 'drive-bet' && action.choice === 'fold')) {
          hand.folded = true
        } else if (action.type === 'drive-raise' || (action.type === 'drive-bet' && action.choice === 'call')) {
          if (action.type === 'drive-raise') {
            if (action.total <= target || action.total > cap(state)) throw new Error('올릴 수 있는 베팅 금액을 확인하세요.')
            target = action.total
            pending = clockwise(state.order, id).slice(1).filter(playerId => !hands[playerId].folded)
          }
          hand.stake += target - hand.street
          hand.street = target
        } else throw new Error('지금은 베팅 단계입니다.')
        break
      }
      case 'draw':
        if (action.type !== 'drive-hit') throw new Error('HIT 또는 STAY를 선택하세요.')
        if (action.choice === 'hit') {
          const [card, ...rest] = deck
          if (card === undefined) throw new Error('공용 덱에 남은 카드가 없습니다.')
          hand.hits = [...hand.hits, card]
          deck = rest
          pending.push(id)
        }
        break
      default:
        throw new Error('선택을 받을 수 없는 단계입니다.')
    }
    return advance({ ...state, hands, pending, deck, target, turn: state.turn + 1 })
  },
  onTimeout(state) {
    if (state.result) return state
    if (state.stage === 'lots') return startHand(state, 1, state.lead)
    if (state.stage === 'roll') return deal(state)
    if (state.stage === 'ready') return settle(state)
    if (state.stage === 'open-card') {
      const hands = { ...state.hands }
      for (const id of state.pending) hands[id] = { ...hands[id], open: 0 }
      return advance({ ...state, hands, pending: [] })
    }
    const id = state.pending[0]
    const action: Move = state.stage === 'draw' ? { type: 'drive-hit', choice: 'stay' }
      : { type: 'drive-bet', choice: state.hands[id].street === state.target ? 'call' : 'fold' }
    return hitStay.onPlayerAction(state, id, action, 0)
  },
  nextRound(state) {
    if (!state.result || !hasNext(state)) throw new Error('다음 라운드를 열 수 없습니다.')
    const lead = clockwise(state.players, state.lead).slice(1).find(id => state.balances[id] > 0)!
    return startHand(state, state.round + 1, lead)
  },
  restartRound(state) {
    if (state.result) throw new Error('판정이 끝난 라운드는 재시작할 수 없습니다.')
    return state.stage === 'lots' ? state : startHand({ ...state, seed: state.seed + 11369 }, state.round, state.lead)
  },
  invalidate(state, id) {
    const hand = state.hands[id]
    if (state.result || !hand || hand.folded || state.stage === 'roll' || contenders(state).length <= 1
      || (state.stage === 'open-card' && hand.open === undefined)) throw new Error('무효 처리할 제출이 없습니다.')
    return advance({ ...state, hands: { ...state.hands, [id]: { ...hand, folded: true } },
      pending: state.pending.filter(playerId => playerId !== id), turn: state.turn + 1 })
  },
  getProgress(state) {
    const rotating = state.stage === 'first-bet' || state.stage === 'draw' || state.stage === 'second-bet'
    const stageMs = state.stage === 'lots' ? 1800 : state.stage === 'roll' ? 1700 : state.stage === 'ready' ? 1400 : undefined
    return {
      round: state.round, rounds: state.round, revealed: Boolean(state.result), stageMs, botDelayMs: 1000,
      revealMs: Object.values(state.out).includes(state.round) ? 5500 : 3800,
      stage: rotating ? `${state.stage}:${state.turn}` : state.stage,
      hasNextRound: hasNext(state), submitted: state.stage === 'ready' ? state.players : [],
    }
  },
  getPublicView: project,
  getPlayerView: (state, id) => project(state, id),
  getHostView: (state, { full }) => project(state, undefined, full),
  getResult(state) {
    const ranking = [...state.players].sort((a, b) => (state.out[b] ?? state.round + 1) - (state.out[a] ?? state.round + 1)
      || state.balances[b] - state.balances[a])
      .map((id, index, sorted) => ({
        id, score: state.balances[id], elapsedMs: 0,
        rank: 1 + sorted.slice(0, index).filter(other => state.out[other] !== state.out[id] || state.balances[other] !== state.balances[id]).length,
      }))
    return { ranking, eliminated: [], resourceChanges: Object.fromEntries(ranking.map(row => [row.id, row.rank === 1 ? 2 : row.rank === 2 ? 1 : 0])) }
  },
  canBotAct: (state, id) => state.stage === 'open-card' ? state.pending.includes(id) : state.pending[0] === id,
  botPolicy(state, id, level) {
    const hand = state.hands[id]
    if (state.stage === 'open-card') return { type: 'drive-open', card: hand.initial.indexOf(Math.min(...hand.initial)) }
    const gap = state.limit! - sum(hand)
    if (state.stage === 'draw') {
      const hit = gap >= { easy: 4, standard: 3, hard: 2 }[level] || (gap < 0 && -gap <= 2)
      return { type: 'drive-hit', choice: hit ? 'hit' : 'stay' }
    }
    const due = state.target - hand.street
    if (gap >= 0 && gap <= 2 && state.target < cap(state)) {
      const increase = Math.max(1, Math.floor((cap(state) - state.target) / 3))
      return { type: 'drive-raise', total: state.target + increase }
    }
    return { type: 'drive-bet', choice: due > 0 && (gap < 0 || gap >= 7) ? 'fold' : 'call' }
  },
}
