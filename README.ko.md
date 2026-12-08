# optbrew 1.0

[English](README.md) · [에이전트 설치](AGENT_INSTALL.md) · [기여 안내](CONTRIBUTING.md)

optbrew는 Google, 네이버, AI 답변 엔진이 사이트를 수집하고 읽는 데 필요한 조건을 점검합니다.
공개 사이트나 로컬 미리보기에서 발견한 문제를 저장소의 수정 후보 파일과 연결합니다.

## 시작

Node.js **22.4 이상**이 필요합니다. Chrome 또는 Edge가 있으면 렌더링과 실험실 성능을 측정합니다.

```powershell
npx --yes --package optbrew@1.0.0 optbrew pulse https://example.com --out audit-pulse
npx --yes --package optbrew@1.0.0 optbrew audit https://example.com --repo . --out audit-full
```

반복 실행 설정은 선택 파일 `optbrew.config.json`에 둡니다. 요약은 `report.md`,
자동 처리에는 `report.json`을 사용합니다. `report.html` 하나에서 **한국어·영어를 전환**하고
Google 검색 결과, 네이버 검색 결과, Open Graph 카드, AI Markdown을 미리 볼 수 있습니다.

## 수정 전후 비교

- 결과는 기술(`plane1_technical`), 의미(`plane2_semantic`), 현장 데이터(`plane3_field`)로 나뉩니다.
  Deterministic Sieve는 모델 토큰 없이 사실 불일치를 찾습니다.
- 의미 검토가 필요하면 `--emit-judge-queue`로 큐를 만듭니다. 3~5페이지씩 독립적으로 검토한 뒤
  `--judge-file judgments.json`으로 다시 실행합니다.
- `--vs <url>`은 경쟁 사이트를 별도 호스트 범위에서 비교합니다. 자동 검사는 `optbrew ci`를 씁니다.
- `fix_spec`과 Advisory Source Map으로 수정 후보와 검증 방법을 확인합니다. 실제 파일을 확인한 뒤
  승인한 변경만 적용합니다.

첫 명령으로 수정 전 결과를 저장합니다. 수정 후 `dist`를 다시 빌드하고 다음 두 명령을 실행합니다.

```powershell
optbrew preview --dir dist --repo . --out before
optbrew preview --dir dist --repo . --out after
optbrew compare --before before/report.json --after after/report.json --out comparison
```

개발 서버를 띄웠다면 `optbrew preview http://127.0.0.1:3000`처럼 루프백 URL을 사용합니다.
전체 흐름은 [스킬 안내](skills/optbrew/SKILL.md)에 있습니다.
