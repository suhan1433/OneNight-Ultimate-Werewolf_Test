import embeddings from './word-embedding-vectors.json'

const encoded: Readonly<Record<string, string>> = embeddings.vectors
const vectors = new Map<string, Float32Array>()

function getVector(word: string) {
  const saved = vectors.get(word)
  if (saved) return saved
  const data = Object.hasOwn(encoded, word) ? Buffer.from(encoded[word], 'base64') : undefined
  if (!data || data.length !== embeddings.dimensions * 4) throw new Error(`히든워드 임베딩이 없습니다: ${word}`)
  const vector = Float32Array.from({ length: embeddings.dimensions }, (_, index) => data.readFloatLE(index * 4))
  vectors.set(word, vector)
  return vector
}

/** Both vectors are L2-normalized by the model export, so their dot product is cosine similarity. */
export function wordCosine(first: string, second: string) {
  const a = getVector(first)
  const b = getVector(second)
  let dot = 0
  for (let index = 0; index < embeddings.dimensions; index++) dot += a[index] * b[index]
  return Math.max(-1, Math.min(1, dot))
}
