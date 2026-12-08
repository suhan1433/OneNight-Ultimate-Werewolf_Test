"""Build server-side Korean hint vectors and dictionary scores with pinned MiniLM.

Install numpy, onnxruntime, and tokenizers, then run this file with Python 3 and curl.
Tokenizer and ONNX weights are cached in devilsplan/.data and stay outside git.
"""
import base64
import json
from pathlib import Path
import re
from subprocess import run
from unicodedata import normalize
from xml.etree.ElementTree import XMLPullParser

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[1]
MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2"
REVISION = "2c4055b12046f11709e9df2c122e59ffbdc2f900"
CACHE = ROOT / ".data" / "word-embedding-model" / REVISION
CACHE.mkdir(parents=True, exist_ok=True)
DICT_REVISION = "42c0d01889f34536e9cf94fe57f62bd2055b1bde"
DICT_MIRROR = f"https://github.com/spellcheck-ko/korean-dict-nikl/tree/{DICT_REVISION}/krdict"
DICT_CACHE = ROOT / ".data" / f"krdict-{DICT_REVISION[:8]}"
SCORE_SCALE = 32767
INVALID_XML_BYTES = bytes(byte for byte in range(32) if byte not in (9, 10, 13))


def model_file(filename):
    destination = CACHE / Path(filename).name
    if not destination.exists():
        staging = destination.with_suffix(".part")
        url = f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{filename}?download=true"
        run(["curl", "--fail", "--location", "--silent", "--show-error", "--retry", "2",
             "--max-time", "120", "--output", str(staging), url], check=True)
        staging.replace(destination)
    return destination


def make_encoder():
    tokenizer = Tokenizer.from_file(str(model_file("tokenizer.json")))
    tokenizer.enable_truncation(max_length=128)
    pad_id = tokenizer.token_to_id("<pad>")
    if pad_id is None:
        raise RuntimeError("Cannot find the model tokenizer padding token")
    tokenizer.enable_padding(pad_id=pad_id, pad_token="<pad>")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(model_file("onnx/model_quantized.onnx")), options, providers=["CPUExecutionProvider"])
    input_names = {item.name for item in session.get_inputs()}
    def encode(batch):
        tokens = tokenizer.encode_batch(batch)
        mask = np.asarray([item.attention_mask for item in tokens], dtype=np.int64)
        inputs = {"input_ids": np.asarray([item.ids for item in tokens], dtype=np.int64), "attention_mask": mask}
        if "token_type_ids" in input_names:
            inputs["token_type_ids"] = np.asarray([item.type_ids for item in tokens], dtype=np.int64)
        embeddings = session.run(None, inputs)[0]
        vectors_unscaled = (embeddings * mask[..., None]).sum(axis=1) / mask.sum(axis=1)[..., None]
        return np.asarray(vectors_unscaled / np.linalg.norm(vectors_unscaled, axis=1, keepdims=True), dtype=np.float32)

    return encode


def lexical_entries(path):
    parser = XMLPullParser(events=("end",))
    with path.open("rb") as source:
        while chunk := source.read(65536):
            parser.feed(chunk.translate(None, INVALID_XML_BYTES))
            for _, entry in parser.read_events():
                if entry.tag == "LexicalEntry":
                    yield entry
                    entry.clear()
    parser.close()


def dictionary_nouns():
    DICT_CACHE.mkdir(parents=True, exist_ok=True)
    nouns = set()
    for index in range(1, 12):
        name = f"{index:03}.xml"
        path = DICT_CACHE / name
        if not path.exists():
            staging = path.with_suffix(".part")
            url = f"https://raw.githubusercontent.com/spellcheck-ko/korean-dict-nikl/{DICT_REVISION}/krdict/{name}"
            run(["curl", "-fsSL", "--retry", "2", "--max-time", "120", "-o", str(staging), url], check=True)
            staging.replace(path)
        for entry in lexical_entries(path):
            pos = entry.find("feat[@att='partOfSpeech']")
            lemma = entry.find("Lemma/feat[@att='writtenForm']")
            if pos is not None and pos.get("val") == "명사" and lemma is not None:
                word = normalize("NFC", lemma.get("val", ""))
                if re.fullmatch("[가-힣]+", word):
                    nouns.add(word)
    return nouns


def encoded_bytes(array, dtype):
    return base64.b64encode(np.asarray(array, dtype=dtype).tobytes()).decode("ascii")


def write_json(filename, value, indent=None):
    staging = filename.with_suffix(".json.tmp")
    staging.write_text(json.dumps(value, ensure_ascii=False, indent=indent) + "\n", encoding="utf-8")
    staging.replace(filename)


def main():
    inventory = ROOT / "packages" / "games" / "word-dossiers.json"
    dossiers = json.loads(inventory.read_text(encoding="utf-8"))
    encode = make_encoder()
    texts = list(dict.fromkeys(text for row in dossiers for text in [row["word"], *row["terms"]]))
    vectors = {word: vector for start in range(0, len(texts), 12)
               for word, vector in zip(texts[start:start + 12], encode(texts[start:start + 12]), strict=True)}
    write_json(inventory.with_name("word-embedding-vectors.json"), {
        "model": MODEL,
        "revision": REVISION,
        "dimensions": 384,
        "vectors": {word: encoded_bytes(vector, "<f4") for word, vector in vectors.items()},
    }, indent=2)

    answers = [row["word"] for row in dossiers]
    answer_vectors = np.stack([vectors[word] for word in answers])
    dictionary = dictionary_nouns()
    words = sorted(dictionary | {word for word in texts if re.fullmatch("[가-힣]+", word)})
    scores = np.empty((len(answers), len(words)), dtype=np.int16)
    print(f"Scoring {len(words)} words against {len(answers)} answers", flush=True)
    for start in range(0, len(words), 64):
        end = start + 64
        batch = encode(words[start:end])
        for index, word in enumerate(words[start:end]):
            if word in vectors:
                batch[index] = vectors[word]
        similarities = np.einsum("ij,kj->ik", answer_vectors, batch)
        if not np.isfinite(similarities).all():
            raise RuntimeError(f"Invalid cosine at dictionary offset {start}")
        scores[:, start:end] = np.rint(np.clip(similarities, -1, 1) * SCORE_SCALE)
    write_json(inventory.with_name("word-dictionary-scores.json"), {
        "source": {
            "name": "국립국어원 한국어기초사전",
            "url": "https://krdict.korean.go.kr/",
            "mirror": DICT_MIRROR,
            "license": "https://creativecommons.org/licenses/by-sa/2.0/kr/",
            "selection": "한글로 된 명사 표제어(중복 제거), 게임 자체 단어, MiniLM으로 생성한 코사인 유사도",
            "entries": len(dictionary),
        },
        "model": MODEL,
        "revision": REVISION,
        "scale": SCORE_SCALE,
        "words": words,
        "scores": {word: encoded_bytes(row, "<i2") for word, row in zip(answers, scores, strict=True)},
    })


if __name__ == "__main__":
    main()
