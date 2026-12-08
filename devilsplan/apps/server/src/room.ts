import { randomBytes, randomInt } from 'node:crypto'
import { catalog } from '../../../packages/games/catalog'
import type { LiveGame } from '../../../packages/games/plugin'
import { drawWordProblems, wordEnvelopeSize } from '../../../packages/games/word-trace'
import { roomEpisodes, seasonSchema } from '../../../packages/protocol'
import type { CommandStamp, Control, GameAction, Participant, Phase, RankEntry, RoomView, SceneClock, SeatRole, SeasonConfig, Session } from '../../../packages/protocol'
import { createScenes, type SceneEvent } from './scenes'

const OFFLINE_GRACE = 15_000
const durations: Partial<Record<Phase, number>> = {
  INTRO: 6500, RESULT: 8000, ELIMINATION: 6500, NEXT: 5500,
}

interface Seat {
  id: string
  name: string
  role: SeatRole
  token: string
  socketId?: string
  offlineAt?: number
  bot: boolean
  eliminated: boolean
  points: number
  tokens: number
  team?: 1 | 2
  performance: number
  commands: Set<string>
}

interface Duel { reason: 'cutoff' | 'winner'; players: string[]; attempt?: number }

export interface RoomSnapshot {
  version: 1
  code: string
  createdAt: number
  lastSeen: number
  leaderId: string
  config: SeasonConfig
  phase: Phase | 'RULE' | 'PRACTICE'
  seats: (Omit<Seat, 'socketId' | 'commands'> & { commands: string[] })[]
  seed: number
  revision: number
  sceneId: number
  episode: number
  clock: SceneClock
  allottedMs: number
  game?: { players: string[]; state: unknown }
  ranking: RankEntry[]
  elimination: string[]
  winner?: string
  decision?: string
  duel?: Duel
  cutoffResolved: boolean
  audit: RoomView['audit']
  usedWordProblems?: string[]
}

export class Room {
  readonly createdAt: number
  lastSeen: number
  readonly seats = new Map<string, Seat>()
  readonly actor: ReturnType<typeof createScenes>
  readonly leaderId: string
  config: SeasonConfig
  revision = 0
  sceneId = 0
  episode = 0
  clock: SceneClock = { deadline: null, pausedMs: null }
  allottedMs = 0
  game?: LiveGame
  ranking: RankEntry[] = []
  elimination: string[] = []
  winner?: string
  decision?: string
  duel?: Duel
  cutoffResolved = false
  audit: RoomView['audit'] = []
  private usedWordProblems: string[] = []

  constructor(readonly code: string, name: string, host: boolean, socketId: string, config: SeasonConfig, now: number,
    private seed = randomInt(0x7fffffff), snapshot?: RoomSnapshot) {
    this.createdAt = snapshot?.createdAt ?? now
    this.lastSeen = snapshot?.lastSeen ?? now
    this.config = config
    const previousPhase = snapshot?.phase
    const skipPreparation = previousPhase === 'RULE' || previousPhase === 'PRACTICE'
    this.actor = createScenes(skipPreparation ? 'PLAY' : previousPhase)
    if (!snapshot) {
      this.leaderId = this.addSeat(name, host ? 'host' : 'player', socketId).id
      return
    }
    this.leaderId = snapshot.leaderId
    this.revision = snapshot.revision
    this.sceneId = snapshot.sceneId
    this.episode = snapshot.episode
    this.clock = snapshot.clock
    this.allottedMs = snapshot.allottedMs
    this.ranking = snapshot.ranking
    this.elimination = snapshot.elimination
    this.winner = snapshot.winner
    this.decision = snapshot.decision
    this.duel = snapshot.duel
    this.cutoffResolved = snapshot.cutoffResolved
    this.audit = snapshot.audit
    this.usedWordProblems = snapshot.usedWordProblems ?? []
    for (const seat of snapshot.seats) {
      this.seats.set(seat.id, {
        ...seat, commands: new Set(seat.commands), offlineAt: seat.bot ? undefined : seat.offlineAt ?? now,
      })
    }
    if (skipPreparation) {
      this.sceneId++
      this.revision++
      this.openGame(now)
    } else if (snapshot.game) this.game = this.plugin.restore(snapshot.game)
  }

  static restore(snapshot: RoomSnapshot, now: number) {
    if (snapshot.version !== 1 || !Array.isArray(snapshot.seats) || !snapshot.seats.some(seat => seat.id === snapshot.leaderId)) {
      throw new Error('저장된 시즌 형식이 유효하지 않습니다.')
    }
    return new Room(snapshot.code, '', false, '', seasonSchema.parse(snapshot.config), now, snapshot.seed, snapshot)
  }

  snapshot(): RoomSnapshot {
    return {
      version: 1, code: this.code, createdAt: this.createdAt, lastSeen: this.lastSeen, leaderId: this.leaderId,
      config: this.config, phase: this.phase,
      seats: [...this.seats.values()].map(({ socketId, commands, ...seat }) => ({ ...seat, commands: [...commands] })),
      seed: this.seed, revision: this.revision, sceneId: this.sceneId, episode: this.episode,
      clock: this.clock, allottedMs: this.allottedMs,
      game: this.game && { players: [...this.game.players], state: this.game.snapshot() }, ranking: this.ranking,
      elimination: this.elimination, winner: this.winner, decision: this.decision,
      duel: this.duel, cutoffResolved: this.cutoffResolved, audit: this.audit,
      usedWordProblems: this.usedWordProblems,
    }
  }

  get phase(): Phase { return this.actor.getSnapshot().value as Phase }
  get leader() { return this.seats.get(this.leaderId)! }
  get hasHost() { return this.leader.role === 'host' }
  get players() { return [...this.seats.values()].filter(seat => seat.role === 'player') }
  get active() { return this.players.filter(seat => !seat.eliminated) }
  get survival() { return this.config.survival !== false }
  get current() { return roomEpisodes(this.config)[this.episode] }
  get plugin() { return catalog[this.current.gameId] }
  get answerMs() { return this.current.options.seconds * 1000 }
  private get gameMs() {
    const progress = this.game?.progress()
    return progress?.observationMs ?? progress?.stageMs ?? this.answerMs
  }

  private addSeat(name: string, role: SeatRole, socketId?: string, bot = false) {
    const token = randomBytes(24).toString('base64url')
    const seat: Seat = {
      id: randomBytes(8).toString('hex'), name, role, token, socketId, bot,
      eliminated: false, points: 0, tokens: 0, performance: 0, commands: new Set(),
    }
    this.seats.set(seat.id, seat)
    return seat
  }

  session(seat: Seat): Session { return { code: this.code, token: seat.token, role: seat.role } }
  join(name: string, role: Exclude<SeatRole, 'host'>, socketId: string) {
    if (this.seats.size >= 48) throw new Error('이 방은 입장 가능한 인원이 가득 찼습니다.')
    if (role === 'player' && this.phase !== 'LOBBY') throw new Error('이미 시작된 시즌입니다. 관전으로 입장하세요.')
    if (role === 'player' && this.players.length >= 12) throw new Error('참가자 좌석이 가득 찼습니다.')
    if (role !== 'display' && [...this.seats.values()].some(seat => seat.name === name && seat.role !== 'display')) throw new Error('이미 사용 중인 닉네임입니다.')
    this.revision++
    return this.addSeat(name, role, socketId)
  }
  resume(token: string, socketId: string) {
    const seat = [...this.seats.values()].find(candidate => candidate.token === token)
    if (!seat) throw new Error('저장된 좌석을 찾을 수 없습니다.')
    seat.socketId = socketId
    seat.offlineAt = undefined
    this.revision++
    return seat
  }
  disconnect(id: string, socketId: string, now: number) {
    const seat = this.seats.get(id)
    if (!seat || seat.socketId !== socketId) return
    seat.socketId = undefined
    seat.offlineAt = now
    if (seat.id === this.leaderId && this.clock.pausedMs !== null) this.setClock(this.clock.pausedMs, now)
    this.revision++
  }

  private management(id: string, lobby = false) {
    if (id !== this.leaderId) throw new Error('방장 권한이 필요합니다.')
    if (lobby && this.phase !== 'LOBBY') throw new Error('시즌이 시작되었습니다.')
  }
  configure(id: string, config: SeasonConfig) {
    this.management(id, true)
    this.config = config
    this.revision++
  }
  bots(id: string, count: number) {
    this.management(id, true)
    const humans = this.players.filter(seat => !seat.bot)
    if (humans.length + count > 12) throw new Error('참가자는 최대 12명입니다.')
    const current = this.players.filter(seat => seat.bot)
    current.slice(count).forEach(seat => this.seats.delete(seat.id))
    for (let i = current.length; i < count; i++) {
      let number = i + 1
      while (this.players.some(seat => seat.name === `연산자 ${number}`)) number++
      this.addSeat(`연산자 ${number}`, 'player', undefined, true)
    }
    this.revision++
  }

  private setClock(ms: number | null, now: number) {
    this.clock = { deadline: ms === null ? null : now + ms, pausedMs: null }
    this.allottedMs = ms ?? 0
  }
  private transition(event: SceneEvent, now: number) {
    const previous = this.phase
    if (!this.actor.getSnapshot().can({ type: event })) throw new Error('지금 진행할 수 있는 장면이 없습니다.')
    this.actor.send({ type: event })
    this.sceneId++
    this.revision++
    if (this.phase === 'RESULT' && this.survival) {
      const revealDuration = this.players.length * 500 + 3300
      this.setClock(Math.max(durations.RESULT!, revealDuration), now)
    } else this.setClock(this.phase === 'RESULT' ? null : durations[this.phase] ?? null, now)
    if (this.phase === 'NEXT') this.game = undefined
    if (previous !== 'PLAY' && this.phase === 'PLAY' && !this.duel) this.openGame(now)
  }
  private nextSeed() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed
  }
  private openGame(now: number, players = this.active, mode: { duel?: boolean } = {}) {
    const options = mode.duel ? { ...this.current.options, rounds: 1 }
        : this.current.gameId === 'word-trace' ? { ...this.current.options, rounds: 2 } : this.current.options
    const seed = this.nextSeed()
    const wordDraw = this.current.gameId === 'word-trace' ? drawWordProblems(this.usedWordProblems, wordEnvelopeSize * players.length, seed) : undefined
    this.game = this.plugin.open(players.map(player => {
      const tokens = mode.duel ? 0 : Math.min(this.plugin.tokenLimit, player.tokens)
      player.tokens -= tokens
      return { id: player.id, tokens }
    }), wordDraw ? { ...options, wordOrder: wordDraw.wordOrder } : options, seed)
    if (wordDraw) this.usedWordProblems = wordDraw.used
    this.setClock(this.gameMs, now)
  }

  private finishObservation(now: number) {
    this.game?.endObservation()
    this.sceneId++
    this.revision++
    this.setClock(this.answerMs, now)
  }
  private note(now: number, message: string) {
    this.audit = [...this.audit.slice(-29), { at: now, message }]
  }
  private actionSeat(id: string, stamp: CommandStamp) {
    const seat = this.seats.get(id)
    if (!seat) throw new Error('좌석을 찾을 수 없습니다.')
    if (seat.commands.has(stamp.commandId)) return
    if (stamp.sceneId !== this.sceneId) throw new Error('장면이 바뀌었습니다. 새 화면에서 다시 시도하세요.')
    return seat
  }
  private remember(seat: Seat, commandId: string) {
    if (seat.commands.size >= 128) seat.commands.delete(seat.commands.values().next().value!)
    seat.commands.add(commandId)
  }

  action(id: string, stamp: CommandStamp, action: GameAction, now: number) {
    const seat = this.actionSeat(id, stamp)
    if (!seat) return
    if (seat.role !== 'player' || seat.eliminated) throw new Error('참가자만 제출할 수 있습니다.')
    if (this.phase !== 'PLAY' || !this.game || this.game.progress().revealed || this.clock.deadline === null || now >= this.clock.deadline) {
      throw new Error('현재 제출을 받는 중이 아닙니다.')
    }
    const elapsed = Math.max(0, this.allottedMs - (this.clock.deadline - now))
    this.submitGameAction(id, action, elapsed, now)
    this.remember(seat, stamp.commandId)
    this.revision++
    this.finishIfReady(now)
  }

  private updateGameStage(previous: string | undefined, now: number) {
    if (this.game?.progress().stage === previous) return false
    this.sceneId++
    this.revision++
    this.setClock(this.gameMs, now)
    return true
  }
  private submitGameAction(id: string, action: GameAction, elapsed: number, now: number) {
    const previous = this.game!.progress().stage
    this.game!.submit(id, action, elapsed)
    this.updateGameStage(previous, now)
  }

  private finishIfReady(now: number) {
    if (!this.game || this.game.progress().revealed) return
    const progress = this.game.progress()
    if (progress.observationMs || progress.submitted.length !== this.game.players.length || this.clock.deadline === null) return
    const soon = now + 2300
    if (this.clock.deadline > soon) {
      this.allottedMs -= this.clock.deadline - soon
      this.clock.deadline = soon
      this.revision++
    }
  }
  private revealRound(now: number) {
    if (!this.game || this.game.progress().revealed) return
    const previous = this.game.progress().stage
    this.game.reveal()
    if (!this.game.progress().revealed) {
      this.updateGameStage(previous, now)
      this.finishIfReady(now)
      return
    }
    this.sceneId++
    this.revision++
    this.setClock(this.game.progress().revealMs ?? 6500, now)
  }

  private award() {
    const result = this.game!.result()
    const rankings = result.ranking
    if (!this.survival) {
      this.ranking = rankings.map(({ id, score, rank }) => ({ id, score, rank, points: 0, tokens: 0 }))
      return
    }
    const counts = new Map<number, number>()
    rankings.forEach(row => counts.set(row.rank, (counts.get(row.rank) ?? 0) + 1))
    this.ranking = rankings.map(row => {
      const average = row.rank + ((counts.get(row.rank) ?? 1) - 1) / 2
      const points = rankings.length > 1 ? Math.round(100 * (rankings.length - average) / (rankings.length - 1)) / 10 : 10
      const tokens = result.resourceChanges[row.id] ?? 0
      const seat = this.seats.get(row.id)!
      seat.points = Math.round((seat.points + points) * 10) / 10
      seat.tokens += tokens
      seat.performance += Number(row.rank === 1)
      return { id: row.id, score: row.score, points, tokens }
    })
    this.elimination = result.eliminated
  }

  private ordered() {
    const last = new Map(this.ranking.map(row => [row.id, row.points]))
    return this.active.sort((a, b) => b.points - a.points || b.performance - a.performance
      || (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0) || a.id.localeCompare(b.id))
  }
  private startDuel(duel: Duel, now: number) {
    this.duel = duel
    this.transition('DUEL', now)
    this.openGame(now, duel.players.map(id => this.seats.get(id)!), { duel: true })
  }
  private finishPuzzle(now: number) {
    const progress = this.game?.progress()
    if (!this.game || !progress?.revealed) throw new Error('먼저 이번 문제의 결과를 공개하세요.')
    if (progress.hasNextRound ?? (progress.round < progress.rounds)) {
      this.game.next()
      this.sceneId++
      this.revision++
      this.setClock(this.gameMs, now)
      return
    }
    if (this.duel) {
      const result = this.game.result().ranking
      const ordered = [...result].sort((a, b) => a.rank - b.rank || a.elapsedMs - b.elapsedMs)
      const repeats = ordered.length > 1 && ordered[0].rank === ordered[1].rank && ordered[0].elapsedMs === ordered[1].elapsedMs
      if (repeats && !this.duel.attempt) {
        this.duel.attempt = 1
        this.openGame(now, this.duel.players.map(id => this.seats.get(id)!), { duel: true })
        this.sceneId++
        this.revision++
        return
      }
      if (repeats) {
        const drawOrder = new Map(ordered.map(row => [row.id, randomInt(0x7fffffff)]))
        ordered.sort((a, b) => a.rank - b.rank || a.elapsedMs - b.elapsedMs
          || this.seats.get(b.id)!.performance - this.seats.get(a.id)!.performance
          || drawOrder.get(a.id)! - drawOrder.get(b.id)!)
        this.decision = '결판 재경기까지 동률인 경우 시즌 경기 1위 횟수와 동률 추첨 순으로 판정합니다.'
        this.note(now, this.decision)
      }
      if (this.duel.reason === 'winner') this.winner = ordered[0].id
      else this.elimination = [...this.elimination, ...ordered.slice(-1).map(row => row.id)]
      this.cutoffResolved = true
      this.duel = undefined
    } else this.award()
    this.transition('CONTINUE', now)
  }
  private removePlayers(ids: string[], now: number) {
    const prior = this.elimination.filter(id => this.seats.get(id)?.eliminated)
    const added = [...new Set(ids)].filter(id => this.active.some(seat => seat.id === id)).slice(0, this.active.length - 1)
    this.elimination = [...prior, ...added]
    for (const id of added) {
      const seat = this.seats.get(id)!
      seat.eliminated = true
      this.note(now, `${seat.name} 탈락`)
    }
    if (this.elimination.length) this.transition('ELIMINATE', now)
    else this.afterElimination(now)
  }
  private afterResult(now: number) {
    const ordered = this.ordered()
    const final = this.episode === this.config.episodes.length - 1 || ordered.length === 1
    if (this.winner) {
      this.transition('FINISH', now)
      return
    }
    if (final) {
      const tied = ordered.filter(seat => seat.points === ordered[0]?.points)
      if (tied.length > 1) this.startDuel({ reason: 'winner', players: tied.map(seat => seat.id) }, now)
      else {
        this.winner = ordered[0]?.id
        this.transition('FINISH', now)
      }
      return
    }
    if (this.cutoffResolved) {
      this.removePlayers(this.elimination, now)
      return
    }
    const expired = this.config.disconnect === 'eliminate'
      ? ordered.filter(seat => seat.offlineAt !== undefined && now - seat.offlineAt >= OFFLINE_GRACE).map(seat => seat.id)
      : []
    const survivors = ordered.filter(seat => !expired.includes(seat.id))
    const remainingRounds = this.config.episodes.length - this.episode - 1
    const limit = Math.max(0, survivors.length - this.plugin.minPlayers)
    let cutoff: string[] = []
    switch (this.config.elimination) {
      case 'lowest':
        if (remainingRounds === 1) cutoff = survivors.slice(survivors.length - Math.min(limit, this.config.cutoff)).map(seat => seat.id)
        break
      case 'threshold':
        cutoff = survivors.filter(seat => seat.points < this.config.threshold).reverse().slice(0, limit).map(seat => seat.id)
        break
      case 'duel':
        if (remainingRounds === 1 && limit > 0) {
          this.elimination.push(...expired)
          this.startDuel({ reason: 'cutoff', players: survivors.slice(-2).map(seat => seat.id) }, now)
          return
        }
        break
      case 'teams': {
        if (this.episode !== 0) break
        const teamPoints = (team: 1 | 2) => {
          const members = survivors.filter(seat => seat.team === team)
          return members.reduce((sum, seat) => sum + seat.points, 0) / Math.max(1, members.length)
        }
        if (teamPoints(1) !== teamPoints(2)) {
          const losing = teamPoints(1) < teamPoints(2) ? 1 : 2
          cutoff = survivors.filter(seat => seat.team === losing).reverse().slice(0, limit).map(seat => seat.id)
        }
        break
      }
    }
    this.removePlayers([...new Set([...this.elimination, ...expired.reverse(), ...cutoff])], now)
  }
  private afterElimination(now: number) {
    if (this.active.length === 1) {
      this.winner = this.active[0].id
      this.transition('FINISH', now)
      return
    }
    this.episode++
    this.decision = undefined
    this.cutoffResolved = false
    this.transition('NEXT', now)
  }
  private advance(now: number) {
    switch (this.phase) {
      case 'INTRO':
      case 'NEXT':
        this.transition('CONTINUE', now)
        break
      case 'PLAY':
        if (this.game?.progress().revealed) this.finishPuzzle(now)
        else if (this.game?.progress().observationMs) this.finishObservation(now)
        else this.revealRound(now)
        break
      case 'RESULT':
        if (this.survival) this.afterResult(now)
        else this.returnToLobby(now)
        break
      case 'ELIMINATION':
        this.afterElimination(now)
        break
      default:
        throw new Error('현재 장면에서는 진행할 수 없습니다.')
    }
  }

  private returnToLobby(now: number) {
    if (this.survival || this.phase !== 'RESULT') throw new Error('단일 경기 결과에서 대기실로 돌아갈 수 있습니다.')
    this.transition('RETURN_LOBBY', now)
    this.game = undefined
    this.ranking = []
  }

  command(id: string, stamp: CommandStamp, command: Control, now: number) {
    this.management(id)
    const seat = this.actionSeat(id, stamp)
    if (!seat) return
    if (!this.hasHost && command.type !== 'start' && command.type !== 'lobby') throw new Error('자동 진행 중에는 사회자 조작을 사용할 수 없습니다.')
    switch (command.type) {
      case 'start':
        if (this.phase !== 'LOBBY') throw new Error('이미 시작된 시즌입니다.')
        for (const episode of roomEpisodes(this.config)) {
          const plug = catalog[episode.gameId]
          if (this.active.length < plug.minPlayers || this.active.length > plug.maxPlayers) {
            throw new Error(`${plug.name}은 ${plug.minPlayers}–${plug.maxPlayers}명으로 진행합니다.`)
          }
        }
        if (this.survival && this.config.elimination === 'teams') this.active.forEach((player, index) => { player.team = index % 2 === 0 ? 1 : 2 })
        this.transition(this.survival ? 'BEGIN' : 'START_SINGLE', now)
        break
      case 'lobby':
        this.returnToLobby(now)
        break
      case 'advance':
        this.advance(now)
        break
      case 'pause':
        if (this.clock.deadline === null || this.clock.deadline <= now) throw new Error('진행 중인 타이머가 없습니다.')
        this.clock = { deadline: null, pausedMs: this.clock.deadline - now }
        break
      case 'resume':
        if (this.clock.pausedMs === null) throw new Error('정지 중인 타이머가 없습니다.')
        this.clock = { deadline: now + this.clock.pausedMs, pausedMs: null }
        break
      case 'extend':
        if (this.clock.deadline === null && this.clock.pausedMs === null) throw new Error('연장할 타이머가 없습니다.')
        if (this.clock.pausedMs !== null) this.clock.pausedMs += command.seconds * 1000
        else this.clock.deadline! += command.seconds * 1000
        this.allottedMs += command.seconds * 1000
        break
      case 'restart':
        if (this.phase !== 'PLAY' || !this.game) throw new Error('진행 중인 문제가 없습니다.')
        this.game.restart()
        this.sceneId++
        this.setClock(this.gameMs, now)
        break
      case 'invalidate':
        if (this.phase !== 'PLAY' || !this.game) throw new Error('진행 중인 문제가 없습니다.')
        const previous = this.game.progress().stage
        this.game.invalidate(command.id)
        if (!this.updateGameStage(previous, now)) this.sceneId++
        if (this.clock.deadline !== null && this.clock.deadline - now < 8000) {
          const extra = now + 8000 - this.clock.deadline
          this.clock.deadline += extra
          this.allottedMs += extra
        }
        this.note(now, `${this.seats.get(command.id)?.name} 제출 무효 처리`)
        break
      case 'eliminate':
      case 'restore': {
        const target = this.seats.get(command.id)
        if (!this.survival || (this.phase !== 'RESULT' && this.phase !== 'ELIMINATION')) throw new Error('결과 또는 탈락 발표에서 조정할 수 있습니다.')
        if (this.winner) throw new Error('결판에서 우승자가 확정됐습니다.')
        if (!target || target.role !== 'player') throw new Error('참가자 좌석을 선택하세요.')
        if (command.type === 'eliminate' && !target.eliminated && this.active.length <= 1) throw new Error('최소 한 명은 생존해야 합니다.')
        target.eliminated = command.type === 'eliminate'
        this.elimination = target.eliminated
          ? [...new Set([...this.elimination, target.id])]
          : this.elimination.filter(candidate => candidate !== target.id)
        this.note(now, `${target.name} ${target.eliminated ? '강제 탈락' : '생존 복구'}`)
        break
      }
    }
    this.remember(seat, stamp.commandId)
    this.revision++
    if (command.type === 'restart') this.note(now, '사회자가 문제를 재시작했습니다.')
    if (command.type === 'extend') this.note(now, `사회자가 ${command.seconds}초 연장했습니다.`)
  }

  tick(now: number) {
    for (const seat of this.seats.values()) {
      const releasable = seat.role === 'spectator' || seat.role === 'display' || (this.phase === 'LOBBY' && seat.id !== this.leaderId)
      if (releasable && seat.offlineAt !== undefined && now - seat.offlineAt > 90_000) {
        this.seats.delete(seat.id)
        this.revision++
      }
    }
    if ([...this.seats.values()].some(seat => seat.socketId)) this.lastSeen = now
    if (this.phase === 'PLAY' && this.game && !this.game.progress().observationMs && !this.game.progress().revealed && this.clock.deadline !== null && now < this.clock.deadline) {
      const elapsed = Math.max(0, this.allottedMs - (this.clock.deadline - now))
      const scene = this.sceneId
      for (const seat of this.active) {
        const replace = (!this.survival || this.config.disconnect === 'bot') && seat.offlineAt !== undefined && now - seat.offlineAt >= OFFLINE_GRACE
        if ((!seat.bot && !replace) || this.game.progress().submitted.includes(seat.id) || !this.game.players.includes(seat.id)) continue
        const delay = (this.game.progress().botDelayMs ?? Math.min(7500, this.allottedMs * 0.38)) + Number.parseInt(seat.id.slice(-2), 16) * 9
        if (elapsed < Math.min(delay, this.allottedMs * 0.7)) continue
        if (!this.game.canBotAct(seat.id)) continue
        const action = this.game.botAction(seat.id, this.current.options.difficulty)
        this.submitGameAction(seat.id, action, elapsed, now)
        this.revision++
        if (this.sceneId !== scene) break
      }
      this.finishIfReady(now)
    }
    if (this.clock.deadline === null || now < this.clock.deadline) return
    this.advance(now)
  }

  view(id: string, now: number): RoomView {
    const seat = this.seats.get(id)!
    const roster: Participant[] = this.players.map(player => ({
      id: player.id, name: player.name, connected: player.bot || Boolean(player.socketId), bot: player.bot,
      eliminated: player.eliminated, points: player.points, tokens: player.tokens, team: player.team,
    }))
    const live = this.phase === 'PLAY' || this.phase === 'RESULT' ? this.game : undefined
    const openHost = seat.role === 'host' && this.config.hostVisibility === 'open'
    const game = !live ? undefined : seat.role === 'host' ? live.hostView(openHost)
      : seat.role === 'player' && !seat.eliminated ? live.playerView(seat.id)
        : live.publicView()
    const redactExpiredObservation = (view: typeof game) =>
      view?.kind === 'echo-archive' && view.status === 'observation' && this.clock.deadline !== null && now >= this.clock.deadline
        ? { ...view, visible: undefined } : view
    return {
      code: this.code, revision: this.revision, serverNow: now, phase: this.phase, sceneId: this.sceneId,
      episode: this.episode, config: this.config, leaderName: this.leader.name, hasHost: this.hasHost,
      viewer: { id, role: seat.role, canManage: seat.id === this.leaderId, canHost: seat.role === 'host' },
      roster, clock: this.clock, game: redactExpiredObservation(game),
      broadcastGame: openHost ? redactExpiredObservation(live?.publicView()) : undefined,
      ranking: this.ranking, elimination: this.elimination,
      winner: this.winner, decision: this.decision, duel: this.duel, audit: seat.role === 'host' ? this.audit : [],
    }
  }
}
