# optbrew 1.2

[제품 소개](https://nowwcastle-sudo.github.io/optbrew/) · [English](README.md) · [에이전트 설치](AGENT_INSTALL.md) · [기여 안내](CONTRIBUTING.md) · [개인정보처리방침](https://nowwcastle-sudo.github.io/optbrew/privacy.html) · [이용약관](https://nowwcastle-sudo.github.io/optbrew/terms.html) · [오프라인 방침](PRIVACY.md) · [오프라인 약관](TERMS.md)

Optbrew는 홈페이지 검색·AI 답변 최적화, 고객 이용 흐름과 실제 성과를 종합 진단합니다. Google, 네이버 및 AI 답변 엔진의 기존 감사 기능을 유지하면서 운영자 승인 기반 개선을 지원합니다.
공개 사이트나 로컬 미리보기에서 발견한 문제를 저장소의 수정 후보 파일과 연결합니다.

## Claude 플러그인 설치

```text
/plugin install optbrew --marketplace nowwcastle-sudo/optbrew
```

## 시작

Node.js **22.4 이상**이 필요합니다. Chrome 또는 Edge가 있으면 렌더링과 실험실 성능을 측정합니다. 공개 홈페이지 첫 감사에는 Google 로그인, 유료 분석, 저장소 연결이 필요하지 않습니다. 마켓플레이스 스킬은 별도 CLI가 필요하니 에이전트 설치 안내를 참고하세요.

```powershell
npx --yes --package optbrew@1.2.3 optbrew pulse https://example.com --out audit-pulse
npx --yes --package optbrew@1.2.3 optbrew audit https://example.com --repo . --out audit-full
```

반복 실행 설정은 선택 파일 `optbrew.config.json`에 둡니다. 요약은 `report.md`,
자동 처리에는 `report.json`을 사용합니다. `report.html` 하나에서 **한국어·영어를 전환**하고
Google 검색 결과, 네이버 검색 결과, Open Graph 카드, AI Markdown을 미리 볼 수 있습니다.

## Sitebrew 프로젝트 감사

Sitebrew `v2.0.0`에서 전달을 마친 뒤 `optbrew preview`로 로컬 빌드를 검사합니다.
공개 URL은 `optbrew audit`, `optbrew pulse`, `optbrew ci`로 검사합니다.
Optbrew는 `--dir`, `--repo`, 현재 폴더에서 `.sitebrew/project.json`의
`handoff.optbrew`를 자동으로 읽습니다. 다른 위치에서는 `--sitebrew <폴더|파일>`을
지정합니다. `--no-repo`를 쓰면 자동 탐색을 끕니다.

직접 지정한 대상·폴더·언어와 `optbrew.config.json` 또는 `--config`의 설정이 우선합니다.
인계받은 경로는 감사 시작 URL과 같은 출처에서 수집합니다. Sitebrew의 감사 준비나 사실 검증이
끝나지 않았으면 보고서에 경고를 표시합니다.

Sitebrew는 사이트, Open Graph 공유 카드, 기본 사이트맵과 robots 파일을 만듭니다.
Optbrew는 SEO·NEO(네이버)·AEO·GEO·LLMO 감사, `llms.txt`, 고급 JSON-LD,
`fixes.md`를 통한 로컬 수정과 재검증을 담당합니다.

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

## 선택 항목: Plane 3 검색 실적·실사용 지표

Plane 1(기술 점검 + 로컬 헤드리스 Chrome Lab CWV)과 Plane 2(Deterministic Sieve + 의미 판정)는
계정·키 없이 실행됩니다. `plane3_field`까지 채우려면 아래 세 가지 방법 중 편한 방식을 고르세요.

1. **화면 캡처 또는 숫자 복붙 (파일 다운로드 없음):** 서치 콘솔·서치어드바이저 화면을 캡처해
   올리거나 기간·클릭수·노출수를 채팅에 붙여넣으면 로컬 요약 파일(`gsc-summary.txt`·`naver-summary.txt`)을
   만들어 `--gsc`·`--naver`로 바로 반영합니다.
2. **내보내기 파일 직접 지정:** 내려받은 Search Console(`.zip`·`.csv`·`.txt`) 또는 네이버
   서치어드바이저(`.txt`·`.csv`) 파일을 `--gsc <경로>`·`--naver <경로>`로 오프라인 파싱합니다.
3. **실사용 필드 CWV 조회 (단독 CLI 전용):** 단독 npm CLI에서는 `optbrew key set google`로
   Google API 키를 로컬 `~/.optbrew/credentials.json`에 저장해 `X-Goog-Api-Key` 헤더로 CrUX/PSI를
   조회할 수 있습니다 (Claude 디렉토리 플러그인은 무계정·무키 정책을 위해 제외됨).


### 선택형 로컬 감시 (개발 후보)
별도로 승인한 스케줄러의 관측 결과를 사용하거나, 기준 보고서에 연결된 새 감사를 자동 호출할 수 있습니다. 알림은 로컬 수신함에만 남기며 Optbrew가 예약을 직접 등록하지는 않습니다. [로컬 감시 설정](https://github.com/nowwcastle-sudo/optbrew/blob/main/docs/optbrew-local-monitor.md)과 `optbrew --help`를 참고하세요.

### Google 사이트 속성 및 웹 스트림 선택 (테스트 클라이언트 전용)

대상 홈페이지 주소만 지정하면 읽기 전용 동의 후 해당 주소와 일치하는 접근 가능한 속성만 표시합니다. 운영자가 도메인 전체 또는 URL 접두어를 직접 선택하고 조회 기간을 별도로 확인합니다. GA4는 --provider ga4로 해당 사이트 호스트와 웹 스트림만 선택하고 속성 전체 집계와 구분합니다. 주요 이벤트 합계는 참고 값으로만 표시합니다. 토큰은 저장하지 않습니다. 공개 앱 승인·배포 준비가 끝나기 전까지 개발자 시험 명령에만 별도 로컬 Desktop 인증 설정 파일이 필요합니다. 일반 사용자에게 개별 OAuth 앱 발급을 요구할 계획은 아닙니다.


URL 접두어 속성에서 끝 슬래시(/) 유무가 다른 주소는 정확히 일치하지 않습니다. 더 넓은 속성의 전체 검색 실적은 별도로 선택·승인받으며 특정 페이지 단독 실적처럼 표시하지 않습니다. GA4는 확인된 사이트 호스트와 웹 스트림을 선택해야 하며, 확인되지 않은 속성 전체를 직접 조회하는 방식은 허용하지 않습니다. Google 인증 링크는 Optbrew가 실행 중인 같은 PC에서 5분 내 승인하세요. 시간이 지나면 이전 링크를 닫고 같은 명령을 재실행하면 됩니다.
