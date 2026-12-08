import dictionary from './word-dictionary-scores.json'

const wordIndexes = new Map(dictionary.words.map((word, index) => [word, index]))
const encodedScores: Readonly<Record<string, string>> = dictionary.scores
const scoreRows = new Map<string, Buffer>()

export function isDictionaryWord(word: string) {
  return wordIndexes.has(word)
}

function scoreRow(hiddenWord: string) {
  if (!Object.hasOwn(encodedScores, hiddenWord)) return
  let row = scoreRows.get(hiddenWord)
  if (!row) {
    row = Buffer.from(encodedScores[hiddenWord], 'base64')
    if (row.length !== dictionary.words.length * 2) throw new Error('히든워드 유사도 데이터 크기가 일치하지 않습니다.')
    scoreRows.set(hiddenWord, row)
  }
  return row
}

export function lookupGuessCosine(hiddenWord: string, guess: string) {
  const index = wordIndexes.get(guess)
  const row = scoreRow(hiddenWord)
  if (index !== undefined && row) return row.readInt16LE(index * 2) / dictionary.scale
}

export function closestWord(hiddenWord: string, excluded: ReadonlySet<string>) {
  const row = scoreRow(hiddenWord)
  if (!row) return
  let best = -Infinity
  let term: string | undefined
  dictionary.words.forEach((word, index) => {
    if (word === hiddenWord || excluded.has(word)) return
    const score = row.readInt16LE(index * 2)
    if (score > best) {
      best = score
      term = word
    }
  })
  if (term) return { term, cosine: best / dictionary.scale }
}
