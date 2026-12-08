import { z } from 'zod'
import { gridOptions, codeSchema, passSchema, type CodeClue, type CodeView, type Difficulty } from '../protocol'
import { random, shuffled } from './random'
import { scoredChallenge } from './scored-challenge'

const sizes = { easy: [3, 5], standard: [4, 7], hard: [5, 8] } as const
type CodeAction = z.infer<typeof codeSchema>
interface CodePuzzle { answer: number[]; clues: CodeClue[]; maxDigit: number; slots: number }
const candidateCache = new Map<string, number[][]>()

export function candidates(slots: number, maxDigit: number) {
  const key = `${slots}:${maxDigit}`
  const cached = candidateCache.get(key)
  if (cached) return cached
  const all: number[][] = []
  function add(prefix: number[]) {
    if (prefix.length === slots) {
      all.push(prefix)
      return
    }
    for (let digit = 1; digit <= maxDigit; digit++) {
      if (!prefix.includes(digit)) add([...prefix, digit])
    }
  }
  add([])
  candidateCache.set(key, all)
  return all
}
export function matches(code: number[], clue: CodeClue) {
  switch (clue.type) {
    case 'parity': return (code[clue.at] % 2 === 0) === clue.even
    case 'sum': return code[clue.a] + code[clue.b] === clue.value
    case 'difference': return code[clue.a] - code[clue.b] === clue.value
    case 'greater': return code[clue.a] > code[clue.b]
    case 'in': return code.includes(clue.value)
    case 'out': return !code.includes(clue.value)
  }
}

export function generateCode(seed: number, difficulty: Difficulty): CodePuzzle {
  const rng = random(seed)
  const [slots, maxDigit] = sizes[difficulty]
  const all = candidates(slots, maxDigit)
  const solution = all[Math.floor(rng() * all.length)]
  const answer = [...solution]
  const pool: CodeClue[] = []
  for (const [a, value] of answer.entries()) {
    pool.push({ type: 'parity', at: a, even: value % 2 === 0 })
    for (let b = a + 1; b < slots; b++) {
      pool.push({ type: 'sum', a, b, value: value + answer[b] })
      pool.push({ type: 'difference', a, b, value: value - answer[b] })
      pool.push(value > answer[b] ? { type: 'greater', a, b } : { type: 'greater', a: b, b: a })
    }
  }
  for (let digit = 1; digit <= maxDigit; digit++) pool.push({ type: answer.includes(digit) ? 'in' : 'out', value: digit })
  const remaining = shuffled(pool, rng)
  let viable = all
  const clues: CodeClue[] = []
  const target = { easy: 0.31, standard: 0.46, hard: 0.58 }[difficulty]

  while (viable.length > 1) {
    let bestIndex = -1
    let bestDistance = Infinity
    let bestFiltered = viable
    for (const [index, clue] of remaining.entries()) {
      const next = viable.filter(code => matches(code, clue))
      if (next.length === viable.length) continue
      const earlyFinish = next.length === 1 && viable.length > 4 ? 1 : 0
      const distance = earlyFinish + Math.abs(next.length / viable.length - target)
      if (distance < bestDistance) {
        bestIndex = index
        bestDistance = distance
        bestFiltered = next
      }
    }
    if (bestIndex < 0) throw new Error('암호의 유일한 해를 찾지 못했습니다.')
    clues.push(remaining.splice(bestIndex, 1)[0])
    viable = bestFiltered
  }
  for (let i = clues.length - 1; i >= 0; i--) {
    const remaining = clues.filter((_, index) => i !== index)
    const alternative = all.some(code => code !== solution && remaining.every(clue => matches(code, clue)))
    if (!alternative) clues.splice(i, 1)
  }
  return { answer, clues, slots, maxDigit }
}

export const sealedCode = scoredChallenge<CodePuzzle, CodeAction, CodeView>({
  id: 'sealed-code',
  options: gridOptions,
  actions: z.discriminatedUnion('type', [codeSchema, passSchema]),
  generate: generateCode,
  validate({ slots, maxDigit }, { digits }) {
    if (digits.length !== slots || new Set(digits).size !== slots || digits.some(digit => digit > maxDigit)) {
      throw new Error(`서로 다른 숫자 ${slots}개를 1–${maxDigit} 범위에서 고르세요.`)
    }
  },
  score(puzzle, action) { return Number(action.digits.every((digit, i) => digit === puzzle.answer[i])) },
  bot(puzzle, seed, difficulty) {
    const rng = random(seed)
    const odds = { easy: 0.48, standard: 0.67, hard: 0.74 }[difficulty]
    if (rng() < odds) return { type: 'code', digits: puzzle.answer }
    const digits = [...puzzle.answer]
    const index = Math.floor(rng() * (digits.length - 1))
    const value = digits[index + 1]
    digits[index + 1] = digits[index]
    digits[index] = value
    return { type: 'code', digits }
  },
  view(puzzle, { revealed, track, tracks, ...context }) {
    return {
      ...context, kind: 'sealed-code', slots: puzzle.slots, maxDigit: puzzle.maxDigit, clues: puzzle.clues,
      result: revealed ? { answer: puzzle.answer, entries: revealed.map(({ playerId, answer, points }) => ({ playerId, points, digits: answer?.digits })) } : undefined,
    }
  },
})
