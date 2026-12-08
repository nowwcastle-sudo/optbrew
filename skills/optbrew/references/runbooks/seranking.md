---
checked: 2026-10-16
source: https://seranking.com/api.html https://seranking.com/api/integrations/mcp
harness: any
---

# SE Ranking 연결하기 (선택, 유료 계정 필요)

## beginner

왜 필요한가: SE Ranking은 AI 검색 인용 같은 실측 수치를 줍니다. 기본 감사는 이 연결 없이 끝까지 갑니다. SE Ranking은 별도의 유료 계정이고 사용량(크레딧)이 내 계정에서 차감됩니다. 비용이 부담되면 이 런북 전체를 건너뜁니다.

1. 브라우저에서 seranking.com에 로그인합니다. 계정이 없으면 만들 수 있지만, 가입과 결제는 내가 직접 결정합니다.
2. SE Ranking 웹 화면에서 내 요금제의 API 사용 권한과 크레딧 조건을 확인합니다. 체험 계정도 계정 화면에서 사용 가능 여부를 확인합니다.
3. OAuth로 연결하려면 4번으로 갑니다. API 키를 쓰려면 로그인한 웹 화면에서 **Settings → API** 또는 **API Dashboard** 메뉴를 찾아 키를 확인합니다. 실제 메뉴 이름과 위치는 계정 화면을 따릅니다.
4. Claude Code를 쓰는 경우, 터미널에서 다음 명령 한 줄을 실행해 MCP 서버를 등록합니다.

```
claude mcp add --transport http --scope local se-ranking https://api.seranking.com/mcp
```

5. Codex를 쓰는 경우, 터미널에서 다음 명령 한 줄을 실행합니다.

```
codex mcp add se-ranking --url https://api.seranking.com/mcp
```

6. 등록 뒤 브라우저에서 SE Ranking OAuth 동의 화면이 열리면 로그인 계정과 요청 권한을 확인하고 연결을 허용할지 결정합니다.
7. 에이전트를 다시 시작하고 SE Ranking 도구가 보이는지 확인합니다.
8. 키(`X-Api-Key`)를 설정 파일, 저장소, 대화창, 보고서에 적지 않습니다.

이 명령은 내 하네스 설정을 바꾸고 인증 절차를 시작할 수 있습니다. 실행 전에 하네스의 현재 도움말(`--help`)로 문법을 확인합니다.

## brief

- SE Ranking 연결은 선택 사항입니다. 웹 화면에서 내 요금제의 API 사용 권한과 크레딧 조건을 확인합니다.
- Claude Code: `claude mcp add --transport http --scope local se-ranking https://api.seranking.com/mcp`. Codex: `codex mcp add se-ranking --url https://api.seranking.com/mcp`. 등록 뒤 브라우저의 OAuth 동의 화면에서 계정과 권한을 확인합니다.
- API 키는 SE Ranking 웹 화면에서 **Settings → API** 또는 **API Dashboard** 메뉴를 찾아 확인합니다. 키를 설정 파일이나 대화에 적지 않습니다.
