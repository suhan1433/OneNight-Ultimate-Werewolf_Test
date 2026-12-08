import type { ZodType } from 'zod'
import type { Episode, GameAction, GameId, GameView } from '../protocol'
import { games } from '../protocol/catalog'
import type { DevilGame, GameResult } from './plugin'

type Options = Episode['options']
type Pass = Extract<GameAction, { type: 'pass' }>
type Move = Exclude<GameAction, Pass>
export interface ChallengeEntry<A, Track> { playerId: string; answer?: A; track?: Track; points: number; passed: boolean }
interface ChallengeState<Puzzle, A, Track, Config> {
  players: string[]
  options: Config
  seed: number
  round: number
  puzzle: Puzzle
  observation: boolean
  scores: Record<string, number>
  elapsed: Record<string, number>
  entries: Record<string, { action: A | Pass; elapsedMs: number }>
  trails?: Record<string, Track>
  sharedTrail?: Track
  revealed?: ChallengeEntry<A, Track>[]
}
type ViewContext<A, Track> = {
  round: number
  rounds: number
  status: 'observation' | 'open' | 'revealed'
  scores: Record<string, number>
  submitted: string[]
  eligible: boolean
  mine?: A | Pass
  submissions?: Record<string, A | Pass>
  track?: Track
  tracks?: Record<string, Track>
  revealed?: ChallengeEntry<A, Track>[]
}
type Challenge<Puzzle, A extends Move, View extends GameView, Track, Config extends Options> = {
  id: GameId
  actions: ZodType<A | Pass>
  options: ZodType<Config>
  observationMs?: (options: Options) => number
  generate(seed: number, difficulty: Options['difficulty']): Puzzle
  generateRound?(seed: number, round: number, difficulty: Options['difficulty'], options: Config): Puzzle
  sharedTrack?(puzzle: Puzzle): boolean
  scoreOnly?: boolean
  bot(puzzle: Puzzle, seed: number, difficulty: Options['difficulty'], track?: Track): A | Pass
  view(puzzle: Puzzle, context: ViewContext<A, Track>): View
} & ({
  validate(puzzle: Puzzle, action: A): void
  score(puzzle: Puzzle, action: A): number
  progression?: undefined
} | {
  progression: {
    init(puzzle: Puzzle): Track
    step(puzzle: Puzzle, track: Track, action: A): { track: Track; locked: boolean }
    score(puzzle: Puzzle, track: Track, answer?: A): number
  }
})

export function scoredChallenge<Puzzle, A extends Move, View extends GameView, Track = never, Config extends Options = Options>(
  challenge: Challenge<Puzzle, A, View, Track, Config>,
):
  DevilGame<ChallengeState<Puzzle, A, Track, Config>, Config, A | Pass, View> {
  type State = ChallengeState<Puzzle, A, Track, Config>
  const progression = challenge.progression
  const puzzleFor = (seed: number, round: number, options: Config) =>
    challenge.generateRound ? challenge.generateRound(seed, round, options.difficulty, options) : challenge.generate(seed + round * 7919, options.difficulty)
  const getTrack = (state: State, id?: string) => {
    if (challenge.sharedTrack?.(state.puzzle)) return state.sharedTrail ?? progression?.init(state.puzzle)
    if (id !== undefined) return state.trails?.[id] ?? progression?.init(state.puzzle)
  }
  function project(state: State, playerId?: string, full = false) {
    return challenge.view(state.puzzle, {
      round: state.round, rounds: state.options.rounds, scores: state.scores,
      status: state.revealed ? 'revealed' : state.observation ? 'observation' : 'open',
      submitted: Object.keys(state.entries), eligible: Boolean(playerId && state.players.includes(playerId)),
      mine: playerId ? state.entries[playerId]?.action : undefined,
      submissions: full ? Object.fromEntries(Object.entries(state.entries).map(([id, value]) => [id, value.action])) : undefined,
      track: getTrack(state, playerId),
      tracks: full && progression && !challenge.sharedTrack?.(state.puzzle) ? { ...state.trails } : undefined,
      revealed: state.revealed,
    })
  }
  const newPuzzle = (state: State, round: number, seed: number): State => ({
    ...state, round, seed, puzzle: puzzleFor(seed, round, state.options),
    entries: {}, trails: undefined, sharedTrail: undefined, revealed: undefined, observation: Boolean(challenge.observationMs),
  })
  const game = games[challenge.id]
  return {
    id: challenge.id, name: game.name, ruleSlides: game.slides, minPlayers: 2, maxPlayers: 12,
    options: challenge.options, actions: challenge.actions,
    init(players, options, seed) {
      const ids = players.map(player => player.id)
      const scores = Object.fromEntries(ids.map(id => [id, 0]))
      return {
        players: ids, options, seed, round: 1, scores, elapsed: { ...scores }, entries: {},
        puzzle: puzzleFor(seed, 1, options), observation: Boolean(challenge.observationMs),
      }
    },
    getProgress(state) {
      return { round: state.round, rounds: state.options.rounds, revealed: Boolean(state.revealed),
        observationMs: state.observation ? challenge.observationMs?.(state.options) : undefined, submitted: Object.keys(state.entries) }
    },
    endObservation(state) { return { ...state, observation: false } },
    onPlayerAction(state, id, action, elapsedMs) {
      if (!state.players.includes(id) || state.revealed || state.observation) throw new Error('지금 경기에서 제출할 수 없습니다.')
      if (state.entries[id]) throw new Error('이미 제출했습니다.')
      if (action.type !== 'pass') {
        if (progression) {
          const track = getTrack(state, id) ?? progression.init(state.puzzle)
          const step = progression.step(state.puzzle, track, action)
          if (challenge.sharedTrack?.(state.puzzle)) {
            if (!step.locked) return { ...state, sharedTrail: step.track }
            return { ...state, sharedTrail: step.track, entries: { ...state.entries, [id]: { action, elapsedMs } } }
          }
          const trails = { ...state.trails, [id]: step.track }
          if (!step.locked) return { ...state, trails }
          return { ...state, trails, entries: { ...state.entries, [id]: { action, elapsedMs } } }
        }
        challenge.validate(state.puzzle, action)
      }
      return { ...state, entries: { ...state.entries, [id]: { action, elapsedMs } } }
    },
    onTimeout(state) {
      if (state.revealed) return state
      if (state.observation) throw new Error('관찰을 먼저 마치세요.')
      const scores = { ...state.scores }
      const elapsed = { ...state.elapsed }
      const revealed = state.players.map(playerId => {
        const entry = state.entries[playerId]
        const passed = entry?.action.type === 'pass'
        const answer = entry?.action && entry.action.type !== 'pass' ? entry.action : undefined
        const track = getTrack(state, playerId)
        const points = passed ? 0 : progression
          ? progression.score(state.puzzle, track ?? progression.init(state.puzzle), answer)
          : answer ? challenge.score(state.puzzle, answer) : 0
        scores[playerId] += points
        if (points) elapsed[playerId] += entry?.elapsedMs ?? state.options.seconds * 1000
        return { playerId, answer, track, points, passed }
      })
      return { ...state, scores, elapsed, revealed }
    },
    nextRound(state) {
      if (!state.revealed || state.round >= state.options.rounds) throw new Error('다음 문제를 열 수 없습니다.')
      return newPuzzle(state, state.round + 1, state.seed)
    },
    restartRound(state) {
      if (state.revealed) throw new Error('판정이 끝난 문제는 재시작할 수 없습니다.')
      return newPuzzle(state, state.round, state.seed + 11369)
    },
    invalidate(state, id) {
      if (state.revealed || !state.entries[id]) throw new Error('무효 처리할 제출이 없습니다.')
      const entries = { ...state.entries }
      delete entries[id]
      const trails = { ...state.trails }
      delete trails[id]
      return { ...state, entries, trails }
    },
    getPublicView: project,
    getPlayerView: (state, id) => project(state, id),
    getHostView: (state, { full }) => project(state, undefined, full),
    getResult(state) {
      return scoreRanking(state.players, state.scores, challenge.scoreOnly ? undefined : state.elapsed)
    },
    botPolicy(state, id, level) {
      let salt = 0
      for (const char of id) salt = (31 * salt + char.charCodeAt(0)) | 0
      return challenge.bot(state.puzzle, state.seed + state.round * 3571 + salt, level, getTrack(state, id))
    },
  }
}


export function scoreRanking(players: readonly string[], scores: Record<string, number>, elapsed?: Record<string, number>): GameResult {
  let rank = 0
  const order = [...players].sort((a, b) => scores[b] - scores[a])
  const ranking = order.map((id, index) => {
    const score = scores[id]
    if (!index || score !== scores[order[index - 1]]) rank = index + 1
    return { id, score, rank, elapsedMs: elapsed?.[id] ?? 0 }
  })
  return { ranking, eliminated: [], resourceChanges: Object.fromEntries(ranking.map(row => [row.id, row.rank === 1 ? 2 : row.rank === 2 ? 1 : 0])) }
}
