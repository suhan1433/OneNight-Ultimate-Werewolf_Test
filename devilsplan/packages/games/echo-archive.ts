import { z } from 'zod'
import { gridOptions, memorySchema, passSchema, type MemoryView, type Difficulty } from '../protocol'
import { random, shuffled } from './random'
import { scoredChallenge } from './scored-challenge'

type MemoryAction = z.infer<typeof memorySchema>
interface MemoryPuzzle {
  layout: number
  glyphCount: number
  visible: number[]
  prompts: number[]
}
const levels = {
  easy: { layout: 6, glyphCount: 6, asked: 3, observation: 12_000 },
  standard: { layout: 9, glyphCount: 9, asked: 4, observation: 11_000 },
  hard: { layout: 12, glyphCount: 12, asked: 5, observation: 10_000 },
}
const indices = (count: number) => Array.from({ length: count }, (_, i) => i)
export function generateEcho(seed: number, difficulty: Difficulty): MemoryPuzzle {
  const rng = random(seed)
  const { layout, glyphCount, asked } = levels[difficulty]
  return {
    layout, glyphCount,
    visible: indices(layout).map(() => Math.floor(rng() * glyphCount)),
    prompts: shuffled(indices(layout), rng).slice(0, asked).sort((a, b) => a - b),
  }
}

export const echoArchive = scoredChallenge<MemoryPuzzle, MemoryAction, MemoryView>({
  id: 'echo-archive',
  options: gridOptions,
  actions: z.discriminatedUnion('type', [memorySchema, passSchema]),
  observationMs: options => levels[options.difficulty].observation,
  generate: generateEcho,
  validate(puzzle, { values }) {
    if (values.length !== puzzle.prompts.length || values.some(value => value !== null && value >= puzzle.glyphCount)) {
      throw new Error('질문 수와 문양 범위를 확인하세요.')
    }
  },
  score(puzzle, action) {
    return puzzle.prompts.reduce((points, tile, index) => points + Number(action.values[index] === puzzle.visible[tile]), 0)
  },
  bot(puzzle, seed, difficulty) {
    const rng = random(seed)
    const odds = { easy: 0.49, standard: 0.64, hard: 0.67 }[difficulty]
    const values = puzzle.prompts.map(tile => rng() < odds ? puzzle.visible[tile] : Math.floor(rng() * puzzle.glyphCount))
    return { type: 'recall', values }
  },
  view(puzzle, { revealed, track, tracks, ...context }) {
    return {
      ...context, kind: 'echo-archive', layout: puzzle.layout, glyphCount: puzzle.glyphCount,
      visible: context.status === 'observation' ? puzzle.visible : undefined,
      prompts: context.status === 'observation' ? undefined : puzzle.prompts,
      result: revealed ? { answer: puzzle.prompts.map(tile => puzzle.visible[tile]), entries: revealed.map(({ playerId, answer, points }) => ({ playerId, points, values: answer?.values })) } : undefined,
    }
  },
})
