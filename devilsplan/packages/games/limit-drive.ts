import { z } from 'zod'
import { gridOptions, driveSchema, passSchema, type Difficulty, type DriveLane, type DriveTrack, type LegacyDriveView, hitStaySchema, type DriveStage, type HitStayView } from '../protocol'
import { driveDecks, recoveryCards } from '../protocol/catalog'
import { random, shuffled } from './random'
import type { DevilGame } from './plugin'
import { scoredChallenge, scoreRanking } from './scored-challenge'

type DriveAction = z.infer<typeof driveSchema>
interface Circuit {
  decks: Record<DriveLane, number[]>
  limit: number
  start: number
  maxDraws: number
  recovery?: boolean
}
function createCircuit(seed: number, difficulty: Difficulty): Circuit {
  const rng = random(seed)
  const levels = {
    easy: { start: 5, maxDraws: 5 },
    standard: { start: 6, maxDraws: 6 },
    hard: { start: 7, maxDraws: 6 },
  }
  const { start, maxDraws } = levels[difficulty]
  const limit = 5 + Math.floor(rng() * 8)
  return {
    limit, start: Math.min(start, limit - 3), maxDraws, recovery: true,
    decks: {
      steady: shuffled(driveDecks.steady, rng),
      surge: shuffled([...driveDecks.surge, ...recoveryCards], rng),
    },
  }
}
function forecast(circuit: Circuit, heat: number, draws: DriveTrack['draws']) {
  return heat > circuit.limit ? 0 : heat - circuit.start
    + 2 * draws.filter(draw => draw.lane === 'surge').length
    + (heat === circuit.limit ? 4 : 0)
}
function start(circuit: Circuit): DriveTrack {
  return { heat: circuit.start, draws: [], bankable: 0 }
}
export const legacyLimitDrive = scoredChallenge<Circuit, DriveAction, LegacyDriveView, DriveTrack>({
  id: 'limit-drive',
  options: gridOptions,
  actions: z.discriminatedUnion('type', [driveSchema, passSchema]),
  generate: createCircuit,
  progression: {
    init: start,
    step(circuit, track, action) {
      if (action.choice === 'bank') return { track, locked: true }
      const lane = action.choice
      const used = track.draws.filter(draw => draw.lane === lane).length
      const value = circuit.decks[lane][used]
      if (value === undefined || track.draws.length >= circuit.maxDraws) throw new Error('더 이상 가동할 수 없습니다.')
      const heat = track.heat + value
      const draws = [...track.draws, { lane, value }]
      return {
        track: { heat, draws, bankable: forecast(circuit, heat, draws) },
        locked: heat === circuit.limit || (!circuit.recovery && heat > circuit.limit) || draws.length >= circuit.maxDraws,
      }
    },
    score(_circuit, track) { return track.bankable },
  },
  bot(circuit, seed, level, track = start(circuit)) {
    const rng = random(seed + track.draws.length * 1619)
    const remaining = circuit.limit - track.heat
    if (circuit.recovery && remaining < 0) {
      const remainingNegatives = circuit.decks.surge.filter(value => value === -1).length
        - track.draws.filter(draw => draw.lane === 'surge' && draw.value === -1).length
      const canRecover = Math.min(remainingNegatives, circuit.maxDraws - track.draws.length) >= -remaining
      return { type: 'drive', choice: canRecover ? 'surge' : 'bank' }
    }
    const threshold = { easy: 5, standard: 4, hard: 3 }[level]
    const choice = remaining < threshold || remaining === 0 ? 'bank'
      : remaining >= 7 || (remaining >= 5 && rng() > 0.55) ? 'surge' : 'steady'
    return { type: 'drive', choice }
  },
  view(circuit, { track, tracks, revealed, ...context }) {
    return { ...context, kind: 'limit-drive', start: circuit.start, limit: circuit.limit, maxDraws: circuit.maxDraws, recovery: circuit.recovery, track,
      review: tracks,
      result: revealed ? { entries: revealed.map(row => {
        const final = row.track ?? start(circuit)
        return {
          playerId: row.playerId, track: final, points: row.points,
          outcome: row.passed ? 'pass' : final.heat > circuit.limit ? 'overload' : row.answer ? 'banked' : 'timeout',
        }
      }) } : undefined,
    }
  },
})

type Options = z.infer<typeof gridOptions>
type DriveMove = z.infer<typeof hitStaySchema> | z.infer<typeof passSchema>
interface Hand {
  initial: number[]
  open?: number
  hits: number[]
  stake: number
  folded: boolean
}
interface Match {
  players: string[]
  options: Options
  seed: number
  round: number
  balances: Record<string, number>
  hands: Record<string, Hand>
  deck: number[]
  limit: number
  maxDraws: number
  order: string[]
  stage: DriveStage
  pending: string[]
  target: number
  result?: NonNullable<HitStayView['result']>
}

const initialChips = 30
const ante = 1
const pack = [...Array<number>(7).fill(-1), ...Array.from({ length: 7 }, (_, index) =>
  Array<number>(7 - index).fill(index + 1)).flat()]
const total = (hand: Hand) => [...hand.initial, ...hand.hits].reduce((sum, card) => sum + card, 0)
const active = (state: Match) => state.order.filter(id => !state.hands[id].folded)
const canContinue = (state: Match) => state.round < state.options.rounds
  && Object.values(state.balances).filter(chips => chips > 0).length >= 2
const betCap = (state: Match) => Math.min(...active(state).map(id => state.balances[id]))

function deal(players: string[], options: Options, seed: number, round: number, balances: Match['balances']): Match {
  const seated = players.filter(id => balances[id] > 0)
  const lead = (round - 1) % seated.length
  const order = [...seated.slice(lead), ...seated.slice(0, lead)]
  const rng = random(seed + round * 7919)
  const limit = 5 + Math.floor(rng() * 8)
  const deck = shuffled(Array.from({ length: Math.ceil(seated.length / 5) }, () => pack).flat(), rng)
  const hands = Object.fromEntries(order.map(id => [id, { initial: deck.splice(0, 3), hits: [], stake: ante, folded: false }]))
  return { players, options, seed, round, balances, hands, deck, limit, order,
    maxDraws: options.difficulty === 'easy' ? 5 : 6, stage: 'open-card', pending: order, target: ante }
}

function advanceStage(state: Match): Match {
  const remaining = active(state)
  if (remaining.length <= 1) return { ...state, stage: 'ready', pending: [] }
  if (state.stage === 'open-card' && !state.pending.length) return { ...state, stage: 'first-bet', pending: remaining }
  if (state.stage === 'first-bet' && !state.pending.length) return { ...state, stage: 'draw', pending: remaining }
  if (state.stage === 'draw' && (!state.pending.length || !state.deck.length)) {
    return { ...state, stage: 'second-bet', pending: remaining }
  }
  if (state.stage === 'second-bet' && !state.pending.length) return { ...state, stage: 'ready' }
  return state
}

function settle(state: Match): Match {
  const contenders = active(state)
  const valid = contenders.filter(id => total(state.hands[id]) <= state.limit)
    .sort((a, b) => total(state.hands[b]) - total(state.hands[a]) || state.hands[b].hits.length - state.hands[a].hits.length)
  const best = valid[0]
  const winners = contenders.length === 1 ? contenders : valid.filter(id =>
    total(state.hands[id]) === total(state.hands[best]) && state.hands[id].hits.length === state.hands[best].hits.length)
  const pot = Object.values(state.hands).reduce((sum, hand) => sum + hand.stake, 0)
  const balances = { ...state.balances }
  const entries = state.players.map(playerId => {
    const hand = state.hands[playerId]
    const stake = hand?.stake ?? 0
    const index = winners.indexOf(playerId)
    const payout = winners.length === 0 ? stake : index < 0 ? 0
      : Math.floor(pot / winners.length) + Number(index < pot % winners.length)
    const points = payout - stake
    balances[playerId] += points
    return { playerId, total: hand && !hand.folded ? total(hand) : undefined, payout, points, winner: index >= 0 }
  })
  return { ...state, balances, result: { entries } }
}

function projectMatch(state: Match, id?: string, full = false): HitStayView {
  const hand = id === undefined ? undefined : state.hands[id]
  const betting = state.stage === 'first-bet' || state.stage === 'second-bet'
  const submitted = state.stage === 'ready' ? state.players
    : state.stage === 'open-card' ? state.order.filter(playerId => !state.pending.includes(playerId)) : []
  return {
    kind: 'limit-drive', stage: state.stage, round: state.round, rounds: state.options.rounds,
    status: state.result ? 'revealed' : 'open', hasNextRound: canContinue(state), submitted, scores: state.balances,
    limit: state.limit, maxDraws: state.maxDraws, remaining: state.deck.length,
    turn: state.stage === 'open-card' ? undefined : state.pending[0],
    pot: Object.values(state.hands).reduce((sum, seat) => sum + seat.stake, 0),
    hand: hand && { initial: hand.initial, open: hand.open, hits: hand.hits },
    betting: betting && hand && id === state.pending[0]
      ? { due: state.target - hand.stake, current: state.target, cap: betCap(state) } : undefined,
    eligible: id !== undefined && (state.stage === 'open-card' ? state.pending.includes(id) : state.pending[0] === id),
    seats: state.players.map(playerId => {
      const seat = state.hands[playerId]
      return { playerId, chips: state.balances[playerId] - (state.result ? 0 : seat?.stake ?? 0),
        stake: seat?.stake ?? 0, folded: seat?.folded ?? false,
        cards: seat ? [...seat.initial.map((card, index) => full || (state.result && !seat.folded) || index === seat.open ? card : null),
          ...seat.hits] : [] }
    }),
    result: state.result,
  }
}

export const limitDrive = {
  id: legacyLimitDrive.id, name: legacyLimitDrive.name, ruleSlides: legacyLimitDrive.ruleSlides,
  minPlayers: legacyLimitDrive.minPlayers, maxPlayers: legacyLimitDrive.maxPlayers,
  options: gridOptions, actions: z.discriminatedUnion('type', [hitStaySchema, passSchema]),
  init(players, options, seed) {
    const ids = players.map(player => player.id)
    return deal(ids, options, seed, 1, Object.fromEntries(ids.map(id => [id, initialChips])))
  },
  onPlayerAction(state: Match, id: string, action: DriveMove, _elapsedMs: number): Match {
    if (state.result || !state.pending.includes(id) || (state.stage !== 'open-card' && id !== state.pending[0])) {
      throw new Error('지금은 내 차례가 아닙니다.')
    }
    const hand = { ...state.hands[id] }
    const hands = { ...state.hands, [id]: hand }
    const pending = state.pending.filter(playerId => playerId !== id)
    let next: Match = { ...state, hands, pending }
    switch (state.stage) {
      case 'open-card':
        if (action.type !== 'drive-open') throw new Error('공개할 기본 카드 한 장을 선택하세요.')
        hand.open = action.card
        break
      case 'first-bet':
      case 'second-bet':
        if (action.type === 'drive-raise') {
          if (action.total <= state.target || action.total > betCap(state)) throw new Error('올릴 수 있는 베팅 금액을 확인하세요.')
          const position = state.order.indexOf(id)
          next = { ...next, target: action.total,
            pending: [...state.order.slice(position + 1), ...state.order.slice(0, position)].filter(playerId => !hands[playerId].folded) }
          hand.stake = action.total
        } else if (action.type === 'drive-bet' || action.type === 'pass') {
          if (action.type === 'pass' || action.choice === 'fold') hand.folded = true
          else hand.stake = state.target
        } else throw new Error('지금은 베팅 단계입니다.')
        break
      case 'draw':
        if (action.type !== 'drive-hit') throw new Error('HIT 또는 STAY를 선택하세요.')
        if (action.choice === 'hit') {
          const [card, ...deck] = state.deck
          if (card === undefined || hand.hits.length >= state.maxDraws) throw new Error('더 이상 카드를 뽑을 수 없습니다.')
          hand.hits = [...hand.hits, card]
          next.deck = deck
          if (total(hand) !== state.limit && hand.hits.length < state.maxDraws) pending.push(id)
        }
        break
      default:
        throw new Error('이번 패의 선택을 마쳤습니다.')
    }
    return advanceStage(next)
  },
  onTimeout(state: Match): Match {
    if (state.result) return state
    if (state.stage === 'ready') return settle(state)
    let next = state
    while (next.stage === state.stage && next.pending.length) {
      const id = next.pending[0]
      const action: DriveMove = next.stage === 'open-card' ? { type: 'drive-open', card: 0 }
        : next.stage === 'draw' ? { type: 'drive-hit', choice: 'stay' }
          : { type: 'drive-bet', choice: next.hands[id].stake === next.target ? 'call' : 'fold' }
      next = limitDrive.onPlayerAction(next, id, action, 0)
    }
    return next
  },
  nextRound(state) {
    if (!state.result || !canContinue(state)) throw new Error('다음 문제를 열 수 없습니다.')
    return deal(state.players, state.options, state.seed, state.round + 1, state.balances)
  },
  restartRound(state) {
    if (state.result) throw new Error('판정이 끝난 문제는 재시작할 수 없습니다.')
    return deal(state.players, state.options, state.seed + 11369, state.round, state.balances)
  },
  invalidate(state, id) {
    if (state.result || !state.hands[id] || state.hands[id].folded || active(state).length <= 1
      || (state.stage === 'open-card' && state.hands[id].open === undefined)) throw new Error('무효 처리할 제출이 없습니다.')
    const hand = { ...state.hands[id], folded: true }
    return advanceStage({ ...state, hands: { ...state.hands, [id]: hand }, pending: state.pending.filter(playerId => playerId !== id) })
  },
  getProgress: state => ({
    round: state.round, rounds: state.options.rounds, stage: state.stage, revealed: Boolean(state.result),
    hasNextRound: canContinue(state), submitted: state.stage === 'ready' ? state.players : [],
  }),
  getPublicView: projectMatch,
  getPlayerView: (state, id) => projectMatch(state, id),
  getHostView: (state, { full }) => projectMatch(state, undefined, full),
  getResult: state => scoreRanking(state.players, state.balances),
  canBotAct(state, id) {
    return state.stage === 'open-card' ? state.pending.includes(id) : state.pending[0] === id
  },
  botPolicy(state, id, level) {
    if (!state.pending.includes(id)) return { type: 'pass' }
    const hand = state.hands[id]
    if (state.stage === 'open-card') {
      return { type: 'drive-open', card: hand.initial.indexOf(Math.min(...hand.initial)) }
    }
    const gap = state.limit - total(hand)
    if (state.stage === 'draw') {
      const hit = gap !== 0 && (gap >= { easy: 4, standard: 3, hard: 2 }[level] || (gap < 0 && -gap <= state.maxDraws - hand.hits.length))
      return { type: 'drive-hit', choice: hit ? 'hit' : 'stay' }
    }
    const cap = betCap(state)
    const due = state.target - hand.stake
    if (gap >= 0 && gap <= 1 && due === 0 && state.target < cap) return { type: 'drive-raise', total: state.target + 1 }
    return { type: 'drive-bet', choice: due > 0 && (gap < 0 || gap > 5) ? 'fold' : 'call' }
  },
} satisfies DevilGame<Match, Options, DriveMove, HitStayView>
