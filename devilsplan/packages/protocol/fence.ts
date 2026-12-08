import type { FenceBoard } from './index'

export const terrainInfo = {
  field: { name: '빈 땅', points: 1 },
  beacon: { name: '관측탑', points: 4 },
  supply: { name: '보급지', points: 2 },
  waste: { name: '폐기지', points: -3 },
} as const

export function edgeCount(size: number) { return 2 * size * (size + 1) }

export function horizontal(size: number, row: number, col: number) {
  return row * size + col
}
export function vertical(size: number, row: number, col: number) {
  return size * (size + 1) + row * (size + 1) + col
}

export function borders(size: number, cell: number) {
  const row = Math.floor(cell / size)
  const col = cell % size
  return [horizontal(size, row, col), horizontal(size, row + 1, col), vertical(size, row, col), vertical(size, row, col + 1)]
}

export function singleFenceLoop(size: number, selected: readonly number[]): boolean {
  if (selected.length < 4 || new Set(selected).size !== selected.length) return false
  const width = size + 1
  const offset = size * width
  const links = new Map<number, number[]>()
  for (const edge of selected) {
    if (!Number.isInteger(edge) || edge < 0 || edge >= edgeCount(size)) return false
    const flat = edge < offset
    const index = flat ? edge : edge - offset
    const from = flat ? Math.floor(index / size) * width + index % size : index
    const to = from + (flat ? 1 : width)
    links.set(from, [...(links.get(from) ?? []), to])
    links.set(to, [...(links.get(to) ?? []), from])
  }
  if ([...links.values()].some(neighbors => neighbors.length !== 2)) return false
  const start = links.keys().next().value!
  const visited = new Set([start])
  const path = [start]
  for (let i = 0; i < path.length; i++) {
    for (const next of links.get(path[i])!) {
      if (!visited.has(next)) {
        visited.add(next)
        path.push(next)
      }
    }
  }
  return visited.size === links.size
}

export function fenceClueMismatches(board: FenceBoard, selected: readonly number[]) {
  const fences = new Set(selected)
  return (board.clues ?? []).filter(({ cell, edges }) =>
    borders(board.size, cell).filter(edge => fences.has(edge)).length !== edges)
}

export function fenceRectangle(size: number, top: number, left: number, bottom: number, right: number) {
  const edges: number[] = []
  for (let col = left; col < right; col++) edges.push(horizontal(size, top, col), horizontal(size, bottom, col))
  for (let row = top; row < bottom; row++) edges.push(vertical(size, row, left), vertical(size, row, right))
  return edges
}

export function evaluateFence(board: FenceBoard, selected: readonly number[]) {
  const fences = new Set(selected)
  const { size, terrain } = board
  const outside = new Set<number>()
  const queue: number[] = []
  function visit(cell: number, found: Set<number>, pending: number[]) {
    if (!found.has(cell)) {
      found.add(cell)
      pending.push(cell)
    }
  }
  for (let i = 0; i < size; i++) {
    if (!fences.has(horizontal(size, 0, i))) visit(i, outside, queue)
    if (!fences.has(horizontal(size, size, i))) visit(size * (size - 1) + i, outside, queue)
    if (!fences.has(vertical(size, i, 0))) visit(i * size, outside, queue)
    if (!fences.has(vertical(size, i, size))) visit(i * size + size - 1, outside, queue)
  }
  function spread(cells: number[], found: Set<number>) {
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]
      const row = Math.floor(cell / size)
      const col = cell % size
      if (row > 0 && !fences.has(horizontal(size, row, col))) visit(cell - size, found, cells)
      if (row < size - 1 && !fences.has(horizontal(size, row + 1, col))) visit(cell + size, found, cells)
      if (col > 0 && !fences.has(vertical(size, row, col))) visit(cell - 1, found, cells)
      if (col < size - 1 && !fences.has(vertical(size, row, col + 1))) visit(cell + 1, found, cells)
    }
  }
  spread(queue, outside)
  const assigned = new Set(outside)
  const regions: { cells: number[]; powered: boolean; score: number }[] = []
  for (let cell = 0; cell < size * size; cell++) {
    if (assigned.has(cell)) continue
    const cells: number[] = []
    visit(cell, assigned, cells)
    spread(cells, assigned)
    const powered = cells.some(index => terrain[index] === 'beacon')
    const score = powered ? cells.reduce((total, index) => total + terrainInfo[terrain[index]].points, 0) : 0
    regions.push({ cells, powered, score })
  }
  const valid = (!board.singleLoop || singleFenceLoop(size, selected)) && fenceClueMismatches(board, selected).length === 0
  return { regions, points: valid ? Math.max(0, regions.reduce((sum, region) => sum + region.score, 0)) : 0 }
}
