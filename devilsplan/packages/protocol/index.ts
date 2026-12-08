import { z } from 'zod'

export const phases = ['LOBBY', 'INTRO', 'PLAY', 'RESULT', 'ELIMINATION', 'NEXT', 'ENDING'] as const
export type Phase = (typeof phases)[number]
export type SeatRole = 'player' | 'host' | 'spectator' | 'display'
export const difficulty = z.enum(['easy', 'standard', 'hard'])
export type Difficulty = z.infer<typeof difficulty>
export const gridOptions = z.object({
  seconds: z.number().int().min(10).max(180),
  rounds: z.number().int().min(1).max(8),
  difficulty,
})
export const gameIds = ['grid-auction', 'sealed-code', 'echo-archive', 'limit-drive', 'word-trace', 'fenceworks'] as const
export type GameId = (typeof gameIds)[number]
export const episodeSchema = z.object({ gameId: z.enum(gameIds), options: gridOptions })
export const seasonSchema = z.object({
  episodes: z.array(episodeSchema).min(1).max(8),
  survival: z.boolean().optional(),
  singleGame: episodeSchema.optional(),
  elimination: z.enum(['none', 'lowest', 'threshold', 'duel', 'teams']),
  cutoff: z.number().int().min(1).max(6),
  threshold: z.number().int().min(0).max(80),
  disconnect: z.enum(['bot', 'eliminate']),
  hostVisibility: z.enum(['fair', 'open']),
})
export type Episode = z.infer<typeof episodeSchema>
export type SeasonConfig = z.infer<typeof seasonSchema>

export function roomEpisodes(config: SeasonConfig): Episode[] {
  return config.survival === false ? [config.singleGame ?? config.episodes[0]] : config.episodes
}

const episode = (gameId: GameId, seconds: number, rounds: number, level: Difficulty): Episode => ({
  gameId, options: { seconds, rounds, difficulty: level },
})
export const presets: Record<'intro' | 'standard' | 'hard' | 'challenge', SeasonConfig> = {
  intro: { episodes: [episode('grid-auction', 45, 2, 'easy'), episode('sealed-code', 55, 2, 'easy')], elimination: 'none', cutoff: 1, threshold: 8, disconnect: 'bot', hostVisibility: 'fair' },
  standard: { episodes: [episode('grid-auction', 45, 2, 'standard'), episode('sealed-code', 65, 2, 'standard'), episode('echo-archive', 36, 2, 'standard')], elimination: 'lowest', cutoff: 1, threshold: 8, disconnect: 'bot', hostVisibility: 'fair' },
  hard: { episodes: [episode('echo-archive', 30, 2, 'hard'), episode('grid-auction', 30, 3, 'hard'), episode('sealed-code', 80, 3, 'hard')], elimination: 'duel', cutoff: 1, threshold: 8, disconnect: 'bot', hostVisibility: 'fair' },
  challenge: { episodes: [episode('limit-drive', 35, 2, 'standard'), episode('word-trace', 30, 2, 'standard'), episode('fenceworks', 65, 2, 'standard')], elimination: 'lowest', cutoff: 1, threshold: 8, disconnect: 'bot', hostVisibility: 'fair' },
}
export const rectSchema = z.tuple([z.number().int().min(0).max(63), z.number().int().min(0).max(63)])
export const passSchema = z.object({ type: z.literal('pass') })
export const claimSchema = z.object({ type: z.literal('claim'), rect: rectSchema, bid: z.number().int().min(0).max(8) })
export const codeSchema = z.object({ type: z.literal('code'), digits: z.array(z.number().int().min(1).max(8)).min(3).max(5) })
export const memorySchema = z.object({ type: z.literal('recall'), values: z.array(z.number().int().min(0).max(11).nullable()).min(2).max(5) })
export const driveSchema = z.object({ type: z.literal('drive'), choice: z.enum(['steady', 'surge', 'bank']) })
export const hitStaySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('drive-open'), card: z.number().int().min(0).max(2) }),
  z.object({ type: z.literal('drive-bet'), choice: z.enum(['call', 'fold']) }),
  z.object({ type: z.literal('drive-raise'), total: z.number().int().positive().max(360) }),
  z.object({ type: z.literal('drive-hit'), choice: z.enum(['hit', 'stay']) }),
])
export const hintSchema = z.object({ type: z.literal('word-hint') })
export const wordSchema = z.object({ type: z.literal('word-guess'), candidate: z.number().int().min(0).max(5) })
export const wordTextSchema = z.object({
  type: z.literal('word-text'),
  text: z.string().trim().min(1).max(40).regex(/^[^\p{Cc}\p{Cf}]+$/u),
})
export const wordTurnSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('word-envelope'), envelope: z.number().int().min(0).max(11) }),
  z.object({ type: z.literal('word-select'), word: wordTextSchema.shape.text }),
  wordTextSchema.extend({ type: z.literal('word-clue') }),
])
export const fenceSchema = z.object({ type: z.literal('fence'), edges: z.array(z.number().int().min(0).max(83)).max(12) })
export const actionSchema = z.discriminatedUnion('type', [claimSchema, codeSchema, memorySchema, driveSchema, hitStaySchema, hintSchema, wordSchema, wordTextSchema, wordTurnSchema, fenceSchema, passSchema])
export type GameAction = z.infer<typeof actionSchema>
export type Rect = z.infer<typeof rectSchema>

export interface Board { size: number; values: number[]; target: number; limit: number; sealed?: number[] }
export const practiceBoard: Board = { size: 4, target: 7, limit: 8, values: [1, 2, 0, 4, 3, 1, 2, 3, 0, 4, 1, 0, 2, 1, 3, 2] }

export interface ClaimResult { playerId: string; rect?: Rect; bid: number; total: number; area: number; verdict: 'won' | 'outbid' | 'invalid' | 'pass' }
interface GameViewBase {
  round: number
  rounds: number
  status: 'observation' | 'open' | 'revealed'
  hasNextRound?: boolean
  submitted: string[]
  mine?: GameAction
  submissions?: Record<string, GameAction>
  scores: Record<string, number>
}
export interface PuzzleView extends GameViewBase {
  kind: 'grid-auction'
  board: Board
  chips?: number
  claims?: ClaimResult[]
}
export type CodeClue =
  | { type: 'parity'; at: number; even: boolean }
  | { type: 'sum' | 'difference'; a: number; b: number; value: number }
  | { type: 'greater'; a: number; b: number }
  | { type: 'in' | 'out'; value: number }
export interface CodeView extends GameViewBase {
  kind: 'sealed-code'
  slots: number
  maxDigit: number
  clues: CodeClue[]
  eligible: boolean
  result?: { answer: number[]; entries: { playerId: string; digits?: number[]; points: number }[] }
}
export interface MemoryView extends GameViewBase {
  kind: 'echo-archive'
  layout: number
  glyphCount: number
  visible?: number[]
  prompts?: number[]
  eligible: boolean
  result?: { answer: number[]; entries: { playerId: string; values?: (number | null)[]; points: number }[] }
}
export type DriveLane = 'steady' | 'surge'
export interface DriveTrack {
  heat: number
  draws: { lane: DriveLane; value: number }[]
  bankable: number
}
export interface LegacyDriveView extends GameViewBase {
  kind: 'limit-drive'
  limit: number
  start: number
  maxDraws: number
  recovery?: boolean
  eligible: boolean
  track?: DriveTrack
  review?: Record<string, DriveTrack>
  result?: { entries: { playerId: string; track: DriveTrack; points: number; outcome: 'banked' | 'overload' | 'timeout' | 'pass' }[] }
}
export const hitStayMaxPlayers = 11
export type DriveStage = 'lots' | 'roll' | 'open-card' | 'first-bet' | 'draw' | 'second-bet' | 'ready'
export interface HitStayView extends GameViewBase {
  kind: 'limit-drive'
  stage: DriveStage
  limit?: number
  maxDraws?: number
  remaining: number
  pot: number
  ante?: number
  lead?: string
  leadSeat?: number
  survival?: boolean
  turn?: string
  eligible: boolean
  seats: { playerId: string; cards: (number | null)[]; chips: number; stake: number; folded: boolean; outRound?: number }[]
  hand?: { initial: number[]; open?: number; hits: number[] }
  betting?: { due: number; current: number; cap: number; committed?: number }
  result?: {
    split?: 'all-bust' | 'tie'
    entries: { playerId: string; total?: number; payout: number; points: number; winner: boolean; busted?: boolean }[]
  }
}
export type DriveView = LegacyDriveView | HitStayView
export type WordStage = 'envelopes' | 'select-word' | 'hints' | 'guess'
export interface WordView extends GameViewBase {
  kind: 'word-trace'
  category?: string
  words: string[]
  directInput?: boolean
  dictionaryAnswers?: boolean
  publicHints?: boolean
  hints: string[]
  semanticHints?: { term: string; cosine: number; attempt?: number; automatic?: boolean }[]
  reward: number
  eligible: boolean
  openedByPlayer?: Record<string, number>
  stage?: WordStage
  setter?: string
  envelopes?: { index: number; owner?: string }[]
  myEnvelope?: { index: number; words: { text: string; used: boolean }[]; selected?: string }
  secretWord?: string
  hintLimit?: number
  turn?: number
  turns?: number
  attempt?: number
  hintsLeft?: number
  hintCutoff?: boolean
  result?: { word?: string; explanation?: string; entries: { playerId: string; guess?: string; hintCount: number; points: number; cosine?: number }[] }
}
export type Terrain = 'field' | 'beacon' | 'supply' | 'waste'
export interface FenceBoard {
  size: number
  budget: number
  terrain: Terrain[]
  singleLoop?: boolean
  singleAttempt?: boolean
  clues?: { cell: number; edges: number }[]
}
export interface FenceView extends GameViewBase {
  kind: 'fenceworks'
  board: FenceBoard
  eligible: boolean
  result?: { entries: { playerId: string; edges?: number[]; points: number; rank?: number }[] }
}
export type GameView = PuzzleView | CodeView | MemoryView | DriveView | WordView | FenceView
export interface Participant {
  id: string
  name: string
  connected: boolean
  bot: boolean
  eliminated: boolean
  points: number
  tokens: number
  team?: 1 | 2
}
export interface RankEntry {
  rank?: number
  id: string
  score: number
  points: number
  tokens: number
}
export interface SceneClock { deadline: number | null; pausedMs: number | null }
export interface Session { code: string; token: string; role: SeatRole }
export interface RoomView {
  code: string
  revision: number
  serverNow: number
  phase: Phase
  sceneId: number
  episode: number
  config: SeasonConfig
  leaderName: string
  hasHost: boolean
  viewer: { role: SeatRole; id?: string; canManage: boolean; canHost: boolean }
  roster: Participant[]
  clock: SceneClock
  game?: GameView
  broadcastGame?: GameView
  ranking: RankEntry[]
  elimination: string[]
  winner?: string
  decision?: string
  duel?: { reason: 'cutoff' | 'winner'; players: string[] }
  audit: { at: number; message: string }[]
}

export const controlSchema = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['start', 'lobby', 'advance', 'pause', 'resume', 'restart']) }),
  z.object({ type: z.literal('extend'), seconds: z.number().int().min(5).max(120) }),
  z.object({ type: z.enum(['invalidate', 'eliminate', 'restore']), id: z.string().max(60) }),
])
export type Control = z.infer<typeof controlSchema>
export interface CommandStamp { sceneId: number; commandId: string }
export type Reply<T> = { ok: true; data: T } | { ok: false; message: string }
export type Ack<T> = (reply: Reply<T>) => void

export interface ClientEvents {
  'room:create': (data: { name: string; host: boolean; config?: SeasonConfig }, ack: Ack<Session>) => void
  'room:join': (data: { code: string; name?: string; role: 'player' | 'spectator' | 'display' }, ack: Ack<Session>) => void
  'room:resume': (data: Pick<Session, 'code' | 'token'>, ack: Ack<Session>) => void
  'season:configure': (data: SeasonConfig, ack: Ack<void>) => void
  'room:bot': (data: { count: number }, ack: Ack<void>) => void
  'game:action': (data: CommandStamp & { action: GameAction }, ack: Ack<void>) => void
  'host:command': (data: CommandStamp & { command: Control }, ack: Ack<void>) => void
}
export interface ServerEvents {
  'room:state': (state: RoomView) => void
}

export function boardSelection(board: Board, [a, b]: Rect) {
  const left = Math.min(a % board.size, b % board.size)
  const right = Math.max(a % board.size, b % board.size)
  const top = Math.min(Math.floor(a / board.size), Math.floor(b / board.size))
  const bottom = Math.max(Math.floor(a / board.size), Math.floor(b / board.size))
  const cells: number[] = []
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) cells.push(row * board.size + col)
  }
  return { cells, total: cells.reduce((sum, cell) => sum + board.values[cell], 0), area: cells.length, sealed: cells.some(cell => board.sealed?.includes(cell)), key: cells.join('.') }
}
