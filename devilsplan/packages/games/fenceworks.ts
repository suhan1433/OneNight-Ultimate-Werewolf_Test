import { z } from 'zod'
import { gridOptions, fenceSchema, passSchema, type Difficulty, type FenceBoard, type FenceView, type Terrain } from '../protocol'
import { borders, edgeCount, evaluateFence, fenceClueMismatches, fenceRectangle, singleFenceLoop } from '../protocol/fence'
import { random, shuffled } from './random'
import { scoredChallenge, scoreRanking } from './scored-challenge'

type FenceAction = z.infer<typeof fenceSchema>
function generateLand(seed: number, difficulty: Difficulty): FenceBoard {
  const sizes = { easy: [4, 8, 2, 3, 2], standard: [5, 10, 3, 5, 4], hard: [6, 12, 4, 7, 7] }
  const [size, budget, beacons, supplies, waste] = sizes[difficulty]
  const terrain: Terrain[] = Array.from({ length: size * size }, () => 'field')
  const rng = random(seed ^ 0x57a999cf)
  const positions = shuffled(terrain.map((_, index) => index), rng)
  positions.slice(0, beacons).forEach(index => { terrain[index] = 'beacon' })
  positions.slice(beacons, beacons + supplies).forEach(index => { terrain[index] = 'supply' })
  positions.slice(beacons + supplies, beacons + supplies + waste).forEach(index => { terrain[index] = 'waste' })
  // Derive the printed constraints from an attainable territory. The score can favor a different loop.
  const tower = positions[0]
  const row = Math.floor(tower / size)
  const col = tower % size
  const left = Math.min(col, size - 2)
  const baseline = new Set(fenceRectangle(size, row, left, row + 1, left + 2))
  const candidates = positions.map(cell => ({ cell, edges: borders(size, cell).filter(edge => baseline.has(edge)).length }))
  const positive = candidates.filter(clue => clue.edges > 0 && clue.cell !== tower)
  const zero = candidates.filter(clue => clue.edges === 0)
  const count = { easy: 2, standard: 3, hard: 5 }[difficulty]
  const clues = [...positive.slice(0, Math.ceil(count / 2)), ...zero.slice(0, Math.floor(count / 2))].sort((a, b) => a.cell - b.cell)
  return { size, budget, terrain, singleLoop: true, singleAttempt: true, clues }
}
export const fenceworks = scoredChallenge<FenceBoard, FenceAction, FenceView>({
  id: 'fenceworks',
  options: gridOptions,
  actions: z.discriminatedUnion('type', [fenceSchema, passSchema]),
  generate: generateLand,
  scoreOnly: true,
  validate(board, action) {
    if (action.edges.length > board.budget || new Set(action.edges).size !== action.edges.length
      || action.edges.some(edge => edge >= edgeCount(board.size))) {
      throw new Error('지도 범위와 울타리 예산을 확인하세요.')
    }
    if (board.singleAttempt) {
      if (!action.edges.length) throw new Error('울타리를 그린 뒤 버저를 누르세요.')
      return
    }
    if (board.singleLoop && !singleFenceLoop(board.size, action.edges)) throw new Error('울타리를 분기 없이 한 바퀴 연결하세요.')
    if (fenceClueMismatches(board, action.edges).length) throw new Error('숫자 단서에 적힌 울타리 개수를 정확히 맞추세요.')
  },
  score(board, action) { return evaluateFence(board, action.edges).points },
  bot(board, seed, level) {
    const { size, budget } = board
    const options: { edges: number[]; points: number }[] = []
    for (let top = 0; top < size; top++) {
      for (let left = 0; left < size; left++) {
        for (let bottom = top + 1; bottom <= size; bottom++) {
          for (let right = left + 1; right <= size; right++) {
            if (2 * (bottom - top + right - left) > budget) continue
            const edges = fenceRectangle(size, top, left, bottom, right)
            const points = evaluateFence(board, edges).points
            if (points > 0) options.push({ edges, points })
          }
        }
      }
    }
    options.sort((a, b) => b.points - a.points)
    const pool = { easy: 8, standard: 4, hard: 2 }[level]
    const chosen = options[Math.floor(random(seed)() * Math.min(pool, options.length))]
    return chosen ? { type: 'fence', edges: chosen.edges } : { type: 'pass' }
  },
  view(board, { revealed, track, tracks, ...context }) {
    const ranking = revealed && scoreRanking(revealed.map(row => row.playerId),
      Object.fromEntries(revealed.map(row => [row.playerId, row.points]))).ranking
    const entries = ranking?.map(({ id, score, rank }) => ({
      playerId: id, points: score, rank, edges: revealed?.find(row => row.playerId === id)?.answer?.edges,
    }))
    return { ...context, kind: 'fenceworks', board, result: entries ? { entries } : undefined }
  },
})
