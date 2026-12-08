# 히든워드 사전 데이터

`word-dictionary-scores.json`의 사전 표제어 출처는 국립국어원 한국어기초사전입니다. 한글 명사 표제어를 추출하고 중복을 제거한 뒤 게임 자체의 정답과 단서 단어를 추가했습니다. 사전 데이터의 가공물은 CC BY-SA 2.0 KR로 제공합니다.

- [국립국어원 한국어기초사전](https://krdict.korean.go.kr/)
- [사용한 사전 XML 스냅샷](https://github.com/spellcheck-ko/korean-dict-nikl/tree/42c0d01889f34536e9cf94fe57f62bd2055b1bde/krdict)
- [사전 데이터 라이선스 전문](https://creativecommons.org/licenses/by-sa/2.0/kr/)

유사도는 공개 [MiniLM 모델](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2)로 계산한 코사인 값을 16비트 정수로 압축한 것입니다. 정답이나 단서가 바뀌면 NumPy, ONNX Runtime, Tokenizers가 설치된 Python 환경에서 `python3 tools/generate-word-embeddings.py`를 실행해 벡터와 사전 유사도 파일을 함께 갱신합니다.
