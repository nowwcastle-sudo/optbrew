[English](README.md) · [한국어](README.ko.md) · [제품 소개](https://optbrew.abrdns.com/) · [에이전트 설치](AGENT_INSTALL.md) · [기여 안내](CONTRIBUTING.md) · [오프라인 개인정보방침](PRIVACY.md) · [오프라인 이용약관](TERMS.md)

# optbrew 1.4

**내 홈페이지가 구글·네이버·AI 답변에서 왜 안 보이는지 찾아내고, 고친 뒤 배포 전에 로컬에서 바로 재검증합니다.**

optbrew는 소상공인·기관·서비스 웹사이트와 온라인 스토어를 위한 로컬 우선 SEO·NEO(네이버)·AEO·GEO·LLMO 통합 감사 엔진이자 코딩 에이전트 플러그인입니다. 운영 주소나 로컬 빌드 폴더를 주면 1분 안팎으로 도달 가능한 페이지를 전수 확인해 검색엔진과 AI 답변 엔진이 막히는 지점, 먼저 고칠 파일·관리자 메뉴, 수정 전후 점수 변화를 쉬운 말과 증거로 보여 줍니다. 회원가입도, 외부 수집 서버도, 필수 유료 API 키도 없습니다.

현재 버전 `v1.4.1` · MIT-NC 라이선스 · Node.js 22.4+ · Claude Code, Codex, Antigravity, Cursor, OpenCode, Pi 지원

```text
점검 결과: 급한 문제 있음 · 확인한 페이지 7쪽 · 기술 점수 83.5/100
먼저 볼 문제: ([매우 급함]·[급함] 먼저 고칠 문제, [보통] 시간 날 때 고칠 문제)
  1. [급함] 검색 결과 설명문 — 검색 결과에 제목 아래 나오는 설명(메타 설명)을 페이지마다 짧고 구체적으로 쓰세요. (영향 5쪽)
  2. [급함] 페이지 제목 — 페이지마다 내용을 설명하는 서로 다른 제목을 넣으세요. (영향 5쪽)
```

## 왜 optbrew인가

- **한 번 실행으로 3개 평면 동시 진단.** 기술 크롤링·헤드리스 Chrome 실험실 성능(`plane1_technical`), 오래된 공지·방문자 핵심 질문 누락(`plane2_semantic`), 서치 콘솔·네이버 서치어드바이저·CrUX 실사용 지표(`plane3_field`)를 한 보고서에 묶습니다.
- **토큰 0개 결정적 체(Deterministic Sieve) + 원문 인용 검증 AI 판정.** 페이지 간 전화번호·주소·영업시간·구조화 데이터 불일치는 모델 호출 없이 즉시 잡아내며, 선택적 `--ai auto` 판정은 실제 HTML에 존재하는 문장을 정확히 인용했을 때만 채택합니다.
- **`20 KB` 이하 초경량 판정 재검토 큐와 폐루프 학습.** `--emit-recheck-queue`가 미노출 본문 구간을 담은 최대 10건의 `absence_items`·`second_check_items` 재검토 큐(`<= 20 KB`)를 생성하고 `--recheck-file`과 짝지어 재크롤링 없이 오탐·누락 의심 항목을 정밀 확정하며, 반복 결함을 `.optbrew/audit-lessons.jsonl`에 기록합니다.
- **3호스트 생명주기 훅 가드 및 서킷브레이커.** Claude Code, Codex(Windows PowerShell 포함), Antigravity 공통 `PreToolUse`·`PostToolUse`·`Stop` 훅이 `.optbrew/` 상태를 보호하고 소스 수정 후 재검증 누락을 막아 줍니다.
- **내 코드 파일 매핑 & 한국형 웹빌더 메뉴 안내.** `audit --repo .`는 내 저장소의 수정 후보 파일(`Advisory Source Map`)을 짚어 주고, 아임웹·카페24·고도몰·Wix·WordPress·Shopify 사이트는 제작 도구를 자동 판별해 해당 관리자 화면 메뉴 경로로 안내합니다.
- **Sitebrew 자동 인계.** Sitebrew(`v2.0+`)가 납품한 폴더의 `.sitebrew/project.json`(`handoff.optbrew`)을 자동으로 읽어 전체 라우트를 시드하고, 미확정 빈칸 사실 여부를 확인한 뒤 `llms.txt`·고급 JSON-LD·`fixes.md` 개선까지 매끄럽게 이어받습니다.

## 3평면(Three-Plane) 감사 구조

| 평면 | 필요한 환경 | 측정·검증 항목 |
| --- | --- | --- |
| `plane1_technical` | Node.js 22.4+ (로컬 Chrome/Edge가 있으면 JS 렌더링·Lab CWV 함께 측정) | `robots.txt`·크롤링 지시어, canonical, 제목·메타 설명, 헤딩 위계, 사이트맵, `llms.txt`, JSON-LD, 네이버 채널 태그, Open Graph 카드, JS 렌더링 텍스트 일치 여부, Lab Core Web Vitals |
| `plane2_semantic` | Deterministic Sieve·`--emit-judge-queue`는 키 불필요; `--ai auto`·`cite`는 로그인된 `claude`·`codex` 또는 `ANTHROPIC_API_KEY` | 페이지 간 사실 불일치, 기한 지난 공지·날짜, 방문자 질문 미응답 항목, 실시간 AI 검색 인용률(`optbrew cite` 및 저장한 네이버 검색 HTML `--naver-html` AI 브리핑 출처 분석) |
| `plane3_field` | 선택 사항: 로컬 GSC/네이버 내보내기 파일, 채팅 캡처·수치 복붙, 또는 `OPTBREW_GOOGLE_API_KEY` | 실제 노출·클릭·검색어 CTR 개선 기회, CrUX/PSI 실사용자 체감 속도 분위수, 단독 `optbrew performance` 성과 보고서 |

## 설치와 빠른 시작

**Node.js 22.4 이상**이 필요합니다. 로컬 Chrome 또는 Edge가 설치되어 있으면 JS 렌더링과 실험실 성능을 함께 측정합니다.

### 1. `npx` 한 줄로 바로 점검

```sh
npx --yes --package optbrew@1.4.1 optbrew audit https://example.com --ai auto --out audit
```

이 PC에 로그인된 `claude`·`codex`나 `ANTHROPIC_API_KEY`가 없다면 `--ai auto`만 빼고 실행하세요. Plane 1과 Plane 2 결정적 체 검사가 계정 없이 완전 오프라인으로 동작합니다.

### 2. 코딩 에이전트에 설치 (권장)

Claude Code, Codex, Antigravity, Cursor, OpenCode, Pi에 **스킬과 내장 CLI를 한 번에** 등록합니다.

```sh
npx --yes --package optbrew@1.4.1 optbrew install --agents claude-code,codex --scope user
```

Claude Code나 Codex에서는 플러그인 마켓플레이스로 바로 추가할 수도 있습니다.

- **Claude Code:** `/plugin marketplace add nowwcastle-sudo/optbrew#v1.4.1` 실행 후 `/plugin install optbrew@optbrew`
- **Codex:** `codex plugin marketplace add nowwcastle-sudo/optbrew --ref v1.4.1` 실행 후 `codex plugin add optbrew@optbrew`

6개 호스트 전체 경로, `doctor` 상태 점검, 제거 명령은 [AGENT_INSTALL.md](AGENT_INSTALL.md)에 있습니다.

## 주요 활용 흐름

- **빠른 표본 점검 vs 전체 감사:** `optbrew pulse <주소>`는 대표 페이지 몇 쪽을 몇 초 안에 훑고, `optbrew audit <주소> --repo .`는 최대 50쪽을 크롤링해 내 소스 코드 수정 후보와 연결합니다.
- **로컬 빌드 점검 및 수정 전후 비교:**
  ```powershell
  optbrew preview --dir dist --repo . --out before
  optbrew preview --dir dist --repo . --out after
  optbrew compare --before before/report.json --after after/report.json --out comparison
  ```
  로컬 개발 서버(`optbrew preview http://127.0.0.1:3000`)도 그대로 점검할 수 있습니다.
- **에이전트용 초경량 판정 재검토 큐:** `--emit-recheck-queue`로 최대 10건의 `absence_items`·`second_check_items` 재검토 큐(`<= 20 KB`)를 만든 뒤 `--recheck-file`로 재크롤링 없이 의심 항목을 확정합니다.
- **경쟁사 비교 및 AI 인용 확인:** `--vs https://competitor.example`로 호스트 격리 비교를 수행하고, `optbrew cite <주소>`(네이버 AI 브리핑은 브라우저에서 저장한 `--naver-html`)로 실제 AI 답변이 내 사이트를 인용하는지 검증합니다.
- **단일 파일 대화형 보고서(`report.html`):** 파일 하나로 **한국어·영어 즉시 전환**, 우선순위 수정 보드, Google·네이버 검색 결과·Open Graph 카드·AI Markdown 실시간 미리보기 인스펙터를 제공합니다.
- **GitHub Actions 배포 품질 관문:**
  ```yaml
  - uses: nowwcastle-sudo/optbrew@v1.4.1
    with:
      url: https://example.com
      fail-on: p0   # p1, regression(--baseline과 함께), score:80
  ```

`audit`·`pulse`·`ci`는 기본으로 `robots.txt`를 준수하며(내 사이트의 실수 차단을 찾을 때만 `--ignore-robots`), `preview`는 로컬 검수를 위해 기본으로 건너뜁니다(`--obey-robots`로 활성화 가능).

## Sitebrew 프로젝트 감사

Sitebrew가 납품한 정적(`out/`) 또는 서버 빌드 폴더에서 `optbrew preview`를 실행하거나, 배포된 URL에 `optbrew audit`을 실행하세요. `--dir`, `--repo`, 현재 폴더(또는 `--sitebrew <폴더|파일>`)의 `.sitebrew/project.json`(`handoff.optbrew`)을 자동으로 읽어 모든 라우트를 수집하고, 미입력 사실 표시 여부를 점검하며, `llms.txt`·고급 JSON-LD·`fixes.md` 개선 루프를 마무리합니다.

## 라이선스

MIT 비상업 라이선스(`MIT-NC`). 개인·교육·연구 및 비상업적 목적으로 무료로 사용할 수 있으며, 상업적 이용·유료 서비스 제공·유상 재배포에는 저작권자의 사전 서면 허가가 필요합니다. 자세한 내용은 [LICENSE](LICENSE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), [PRIVACY.md](PRIVACY.md), [TERMS.md](TERMS.md)를 참조하세요.
