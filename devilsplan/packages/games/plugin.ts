import type { ZodType } from 'zod'
import type { Difficulty, GameAction, GameView } from '../protocol'

export interface GamePlayer { id: string; tokens: number }
export interface HostGameAccess { full: boolean }
export interface GameProgress {
  round: number
  rounds: number
  revealed: boolean
  observationMs?: number
  stage?: string
  stageMs?: number
  botDelayMs?: number
  revealMs?: number
  hasNextRound?: boolean
  submitted: string[]
}
export interface GameRank { id: string; score: number; rank: number; elapsedMs: number }
export interface GameResult {
  ranking: GameRank[]
  eliminated: string[]
  resourceChanges: Record<string, number>
}
export interface DevilGame<State, Options, Action, View> {
  id: string
  name: string
  minPlayers: number
  maxPlayers: number
  options: ZodType<Options>
  actions: ZodType<Action>
  tokenLimit?: number
  ruleSlides: readonly { title: string; body: string }[]
  init(players: GamePlayer[], options: Options, seed: number): State
  onPlayerAction(state: State, playerId: string, action: Action, elapsedMs: number): State
  onTimeout(state: State): State
  endObservation?(state: State): State
  nextRound(state: State): State
  restartRound(state: State): State
  invalidate(state: State, playerId: string): State
  getProgress(state: State): GameProgress
  getPublicView(state: State): View
  getPlayerView(state: State, playerId: string): View
  getHostView(state: State, access: HostGameAccess): View
  getResult(state: State): GameResult
  canBotAct?(state: State, playerId: string): boolean
  botPolicy(state: State, playerId: string, difficulty: Difficulty): Action
}

export interface LiveGame {
  players: readonly string[]
  snapshot(): unknown
  progress(): GameProgress
  submit(id: string, action: GameAction, elapsedMs: number): void
  reveal(): void
  endObservation(): void
  next(): void
  restart(): void
  invalidate(id: string): void
  publicView(): GameView
  playerView(id: string): GameView
  hostView(full: boolean): GameView
  result(): GameResult
  canBotAct(id: string): boolean
  botAction(id: string, level: Difficulty): GameAction
}

export function registerGame<State, Options, Action extends GameAction, View extends GameView>(
  plugin: DevilGame<State, Options, Action, View>,
) {
  function run(players: string[], initial: State): LiveGame {
    let state = initial
    return {
      players,
      snapshot: () => state,
      progress: () => plugin.getProgress(state),
      submit: (id, action, elapsedMs) => { state = plugin.onPlayerAction(state, id, plugin.actions.parse(action), elapsedMs) },
      reveal: () => { state = plugin.onTimeout(state) },
      endObservation: () => { if (plugin.endObservation) state = plugin.endObservation(state) },
      next: () => { state = plugin.nextRound(state) },
      restart: () => { state = plugin.restartRound(state) },
      invalidate: id => { state = plugin.invalidate(state, id) },
      publicView: () => plugin.getPublicView(state),
      playerView: id => plugin.getPlayerView(state, id),
      hostView: full => plugin.getHostView(state, { full }),
      result: () => plugin.getResult(state),
      canBotAct: id => plugin.canBotAct?.(state, id) ?? true,
      botAction: (id, level) => plugin.botPolicy(state, id, level),
    }
  }
  return {
    id: plugin.id, name: plugin.name, minPlayers: plugin.minPlayers, maxPlayers: plugin.maxPlayers, tokenLimit: plugin.tokenLimit ?? 0,
    open(players: GamePlayer[], options: unknown, seed: number): LiveGame {
      return run(players.map(player => player.id), plugin.init(players, plugin.options.parse(options), seed))
    },
    restore(record: { players: string[]; state: unknown }): LiveGame {
      return run(record.players, record.state as State)
    },
  }
}
