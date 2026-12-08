import assert from 'node:assert/strict'
import { test } from 'node:test'
import dossiers from './word-dossiers.json'
import dictionary from './word-dictionary-scores.json'
import { isDictionaryWord, lookupGuessCosine } from './word-dictionary'
import { wordCosine } from './word-embeddings'

test('every published hint has a normalized model vector and a finite cosine', () => {
  for (const file of dossiers) {
    assert.equal(file.terms.length, file.clues.length)
    assert.ok(Math.abs(wordCosine(file.word, file.word) - 1) < 1e-6)
    for (const term of file.terms) {
      const score = wordCosine(file.word, term)
      assert.ok(Number.isFinite(score) && score >= -1 && score <= 1)
      assert.equal(score, wordCosine(term, file.word))
    }
  }
})

test('the Korean embeddings rank verified related terms above unrelated ones', () => {
  assert.ok(wordCosine('나침반', '자침') > wordCosine('나침반', '초콜릿'))
  assert.ok(wordCosine('프리즘', '굴절') > wordCosine('프리즘', '겨울'))
  assert.ok(wordCosine('부표', '정박') > wordCosine('부표', '초콜릿'))
})

test('dictionary scores cover ordinary nouns and agree with uncompressed hint cosines', () => {
  assert.ok(dictionary.source.entries > 25_000)
  assert.equal(new Set(dictionary.words).size, dictionary.words.length)
  assert.ok(isDictionaryWord('사과'))
  assert.ok(!isDictionaryWord('abc123'))
  for (const { word, terms } of dossiers) {
    assert.equal(lookupGuessCosine(word, word), 1)
    assert.ok(Number.isFinite(lookupGuessCosine(word, '사과')))
    assert.equal(lookupGuessCosine(word, 'abc123'), undefined)
    for (const term of terms) {
      if (isDictionaryWord(term)) assert.ok(Math.abs(lookupGuessCosine(word, term)! - wordCosine(word, term)) < 1 / dictionary.scale)
    }
  }
})
