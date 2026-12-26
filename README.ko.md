# optbrew 1.3

[제품 소개](https://optbrew.abrdns.com/) · [English](README.md) · [에이전트 설치](AGENT_INSTALL.md) · [기여 안내](CONTRIBUTING.md) · [개인정보처리방침](https://optbrew.abrdns.com/privacy.html) · [이용약관](https://optbrew.abrdns.com/terms.html) · [오프라인 방침](PRIVACY.md) · [오프라인 약관](TERMS.md)

**내 홈페이지가 구글·네이버·AI 답변에서 왜 안 보이는지, 무엇부터 고칠지 알려 줍니다.**

Optbrew는 작은 사업장·기관 홈페이지를 위한 무료 오픈소스 점검 도구입니다. 주소 하나를 주면 1분 안팎으로 닿는 페이지를 모두 확인합니다. 검색엔진과 AI가 막히는 곳, 먼저 고칠 페이지, 고친 뒤 확인하는 방법을 쉬운 말로 알려 줍니다. 내 컴퓨터에서 돌며 가입·구글 로그인·유료 계정이 필요 없습니다.

점검이 끝나면 터미널에 이렇게 나옵니다. AI 검사 없이 실행한 결과의 앞부분입니다.

```text
점검 결과: 급한 문제 있음 · 확인한 페이지 7쪽 · 기술 점수 83.5/100
먼저 볼 문제: ([매우 급함]·[급함] 먼저 고칠 문제, [보통] 시간 날 때 고칠 문제)
  1. [급함] 검색 결과 설명문 — 검색 결과에 제목 아래 나오는 설명(메타 설명)을 페이지마다 짧고 구체적으로 쓰세요. (영향 5쪽)
  2. [급함] 페이지 제목 — 페이지마다 내용을 설명하는 서로 다른 제목을 넣으세요. (영향 5쪽)
```

Claude Code·Codex 같은 에이전트에서 `$optbrew`로 부르면 주요 페이지의 지난 공지와 방문자 질문에 대한 답이 있는지도 읽고, 고칠 점을 설명하고, 승인한 수정을 내 사이트 원본에 반영한 뒤 다시 확인합니다.

## 시작

Node.js **22.4 이상**이 필요합니다. Chrome 또는 Edge가 있으면 화면 표시와 실험실 성능을 측정합니다.

1. AI 검사를 켜고 점검합니다(권장). 이 컴퓨터에서 로그인해 둔 `claude` 또는 `codex` 명령이나 환경 변수 `ANTHROPIC_API_KEY` 중 하나가 필요합니다.

   ```sh
   npx --yes --package optbrew@1.3.0 optbrew audit https://example.com --ai auto --out audit
   ```

   `--ai auto`는 지난 공지·날짜, 방문자 질문에 대한 답, AI 답변에 쓰일 내용까지 읽습니다. 읽은 페이지의 글이 그 AI 서비스로 전송되고, 내 계정의 사용량을 씁니다. AI 판정은 실행마다 조금 다를 수 있고 틀릴 수 있으니 함께 나오는 인용 문장을 확인하세요. 셋 중 아무것도 없으면 `--ai auto`를 빼고 실행합니다. 그러면 내용 검사는 하지 않습니다.

2. 에이전트에서 씁니다. 이 한 줄이 Claude Code와 Codex에 스킬을 **CLI와 함께** 등록합니다. 새 세션에서 `$optbrew`로 부르면 됩니다.

   ```sh
   npx --yes --package optbrew@1.3.0 optbrew install --agents claude-code,codex --scope user
   ```

   다른 에이전트, `doctor` 확인, 제거 방법은 [에이전트 설치 안내](AGENT_INSTALL.md)에 있습니다.

Claude Code에서는 이 저장소를 플러그인으로 추가해도 됩니다: `/plugin marketplace add nowwcastle-sudo/optbrew` 뒤 `/plugin install optbrew@optbrew`. 스킬과 CLI가 함께 설치되고 에이전트가 `optbrew` 명령을 바로 씁니다. Claude 플러그인 디렉토리에서 받은 사본은 그 디렉토리 규칙 때문에 스킬만 담습니다. 그 경우에는 2단계도 실행하세요.

Codex에서는 이 저장소를 플러그인 마켓플레이스로 추가할 수도 있습니다. `codex plugin marketplace add nowwcastle-sudo/optbrew` 다음에 `codex plugin add optbrew@optbrew`를 실행하면 스킬과 CLI가 함께 설치됩니다.

`pulse`는 몇 쪽만 몇 초 안에 봅니다. `audit --repo .`는 문제를 내 저장소의 수정 후보 파일과 연결합니다.

`audit`와 `pulse`는 **내 사이트 점검용**입니다. 실수로 사이트를 막아 둔 것도 찾아야 하므로 robots.txt가 막은 페이지도 읽습니다. 남의 사이트를 볼 때는 `--obey-robots`를 붙이세요. 그러면 그 사이트의 robots.txt가 막은 페이지는 읽지 않습니다.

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
- CLI만으로 내용 검사까지 하려면 `--ai auto`를 붙입니다. 이미 로그인한 `claude`·`codex`
  명령이나 `ANTHROPIC_API_KEY`로 3~5페이지씩 판정합니다. 판정 근거 문장이 실제 페이지에
  있을 때만 결과로 인정합니다. `--ai claude|codex|anthropic`으로 하나를 고르고,
  `OPTBREW_AI_MODEL`로 모델을 정합니다.
- 에이전트에서 쓰거나 직접 검토하려면 `--emit-judge-queue`로 큐를 만들고, 검토한 뒤
  `--judge-file judgments.json`으로 다시 실행합니다.
- CLI가 없으면(예: Claude 플러그인 디렉토리의 스킬만 받은 경우) 스킬이 에이전트의 페이지
  읽기 도구로 간이 점검을 하고 바로 결과를 냅니다. 점수·렌더링·속도 측정은 없습니다.
- `--vs <url>`은 경쟁 사이트를 별도 호스트 범위에서 비교합니다. 자동 검사는 `optbrew ci`를 씁니다.
- 아임웹·카페24·고도몰·Wix·WordPress·Shopify로 만든 사이트는 제작 도구를 알아보고, 고칠 곳을 그
  도구의 관리자 화면 메뉴로 안내합니다.
- `--pdf`를 붙이면 설치된 Chrome·Edge로 `report.pdf`도 만듭니다.
- `optbrew cite <주소>`는 웹 검색을 하는 AI에게 손님이 할 질문을 묻고, 답변이 이 사이트를 출처로
  인용하는지 확인합니다. 이미 로그인한 `claude`·`codex`·`agy`(Antigravity, Gemini) 명령이나 `ANTHROPIC_API_KEY`를 쓰며(`--ai`로 고름), 질문은
  `--question`으로 주거나 비워 두면 AI가 사이트를 보고 3개를 만듭니다. 네이버는 자동 검색을 금지하므로,
  브라우저에서 네이버 검색 결과를 저장(Ctrl+S)한 파일을 `--naver-html`로 주면 AI 브리핑의 출처를 읽습니다.
  고친 뒤 `--baseline 이전/cite.json`으로 같은 질문을 다시 묻고, 두 보고서 폴더에 cite.json이 있으면
  `optbrew compare`가 인용 변화도 함께 보여 줍니다. 인용되지 않은 질문은 AI가 대신 인용한 페이지 하나와
  이 사이트(최대 10쪽)를 optbrew 이름으로 열어(robots.txt 준수) 비교하고, 그 페이지에는 있고 확인한 우리 쪽에는
  없는 내용을 cite.md에 적습니다. 내용마다 그 페이지에 실제로 있는 문장을 근거로 붙입니다.
- GitHub에서 배포마다 검사하려면 워크플로에 다음 단계를 넣습니다. 차단 문제(P0)가 있으면 작업이
  실패하고, 보고서는 작업 결과물로 올라갑니다.

  ```yaml
  - uses: nowwcastle-sudo/optbrew@main
    with:
      url: https://example.com
      fail-on: p0   # p1, regression(--baseline과 함께), score:80
  ```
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
