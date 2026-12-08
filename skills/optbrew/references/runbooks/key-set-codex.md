---
checked: 2026-10-16
source: https://learn.chatgpt.com/docs/config-file/config-basic https://learn.chatgpt.com/docs/agent-approvals-security
harness: codex
---

# Codex에서 Google 키 쓰기

## beginner

왜 필요한가: Codex의 sandbox 설정에 따라 명령이 읽을 수 있는 파일과 전달받는 환경 변수가 달라집니다. 먼저 키를 내 컴퓨터의 키 파일에 저장합니다. Codex에서 파일을 읽을 수 있으면 optbrew가 저장한 키를 사용할 수 있습니다. 키는 내 터미널에서만 넣고 Codex 대화창에는 붙이지 않습니다.

1. 별도의 터미널 창을 엽니다. Windows는 시작(Start) 메뉴에서 `Windows PowerShell`을 입력해 열고, macOS는 Spotlight(⌘+Space)에서 `Terminal`을 입력해 엽니다.
2. 다음 명령 한 줄을 붙여 넣고 Enter를 누릅니다.

```
node "{{skill_root}}/scripts/key.mjs" set google
```

3. 키를 입력하라는 안내가 나오면 복사해 둔 키를 붙여 넣고 Enter를 누릅니다. 입력한 글자가 화면에 보이지 않는 것이 정상입니다.
4. 터미널 창을 닫고 Codex로 돌아가 감사를 요청합니다. 저장 확인 명령은 `key-set-local` 런북 7번에 있습니다.
5. 에이전트가 "Google 키 있음"이라고 알려 주면 끝입니다.
6. "Google 키 없음"이라고 나오면 `key-set-local` 런북 7번으로 저장 상태를 확인합니다. 저장되지 않았다면 2번부터 다시 합니다. 저장되어 있다면 에이전트에게 sandbox가 키 파일 읽기를 막는지 확인해 달라고 합니다.
7. sandbox가 사용자 폴더의 키 파일 읽기를 막는 경우에만 운영체제에 `OPTBREW_GOOGLE_API_KEY` 환경 변수를 만듭니다. 키가 사용자 계정에서 실행하는 프로그램에 노출될 수 있으므로 마지막 수단으로 씁니다. Windows는 시작 메뉴에서 `환경 변수`를 검색해 **계정에 대한 환경 변수 편집**을 엽니다. **새로 만들기**를 누르고 변수 이름에 `OPTBREW_GOOGLE_API_KEY`, 변수 값에 키를 입력한 뒤 **확인**을 누릅니다. Windows 한국어 UI 기준이며 환경에 따라 메뉴 이름이 조금 다를 수 있습니다.
8. 환경 변수를 만든 뒤에도 Codex 명령에 변수가 안 보이면 `config.toml`(위치는 `network-codex-config` 런북 2번)의 `[shell_environment_policy]`에서 `ignore_default_excludes = true`를 확인합니다. 이 설정은 이름에 `KEY` 등이 포함된 환경 변수를 걸러 내는 기본 필터를 건너뜁니다. 별도 제외 규칙은 계속 적용됩니다.
9. 설정 파일에는 키 값을 적지 않습니다.
10. Codex를 다시 켜고 감사를 요청합니다.

## brief

- 내 터미널에서 `key-set-local`대로 `node "{{skill_root}}/scripts/key.mjs" set google`을 실행합니다. Codex의 키 파일 접근은 sandbox 설정에 따릅니다.
- sandbox가 사용자 폴더의 키 파일 읽기를 막는 경우에만 OS 환경 변수 `OPTBREW_GOOGLE_API_KEY`를 만듭니다. 변수가 전달되지 않으면 `config.toml`의 `[shell_environment_policy]`에서 `ignore_default_excludes = true`를 확인합니다. 키 값을 설정 파일에 적지 않습니다.
- 키를 Codex 대화창에 붙이지 않습니다.
