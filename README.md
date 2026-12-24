# orca-orchestration-template

ORCA 오케스트레이션 템플릿

문서 한 건을 맡기고, 보고서와 실제 문단을 대조하는 방법을 연습합니다. **Python 3.10 이상**의 표준 라이브러리만 사용합니다. 첫 실습에는 Orca 설치, 계정, 네트워크, AI 모델, 운영 DB가 필요하지 않습니다.

1. [가이드 열기](docs/index.html) — 내려받은 폴더에서 `docs/index.html`을 브라우저로 여세요. **실습 바로 시작**을 누르면 연결 단계를 건너뜁니다. 브라우저에서만 실습하려면 아래 ‘화면에서 한 회차 진행하기’를 따라 하세요.
2. 터미널에서도 같은 표본을 대조하려면 저장소 루트에서 다음 명령을 실행하세요.

```sh
python -B tools/demo.py --case handoff
```

| 예제 문서 | 사용 방법 절에서 확인할 결과 | 다음 인계 |
| --- | --- | --- |
| complete.md | 1문단 실행 명령 PASS, 2문단 기대 결과 PASS | 가능 |
| missing.md | 1문단 실행 명령 PASS, 기대 결과 FAIL | 보류 |

두 보고서 모두 열람할 수 있습니다. **원본 변경 0건**과 **모의 실습 완료**가 나오면 성공입니다. 결함 표본의 다른 절에 있는 기대 결과는 인정하지 않습니다. 두 표본을 한 건씩 검토하며 문서 안의 명령은 실행하지 않습니다. 기록을 남길 수 있도록 저장소에 쓰기 권한이 필요합니다.

## 화면에서 한 회차 진행하기

1. [인계 검증](docs/index.html#pilot)에서 complete.md를 읽고 두 항목의 판정을 선택하세요. **근거와 대조** 후 판정이 맞으면 **이 표본으로 요청 작성**을 누르세요. missing.md도 시도해 보세요.
2. [요청문 작성](docs/index.html#execute)에서 원문, 담당, 인수 조건과 종료점을 확인하세요. 직접 작성하려면 예제 선택 없이 이 단계부터 시작해도 됩니다. 조건은 한 줄에 하나씩 입력합니다. **요청서 .md**로 저장하거나 복사하고, **범위 확인 및 회차 시작**을 누르세요.
3. [재개·완료](docs/index.html#resume)에서 대상과 허용 범위를 기록하고 인계하세요. 담당 탭마다 요청문을 복사하거나 내려받을 수 있습니다. 각 검사의 결과와 문단 또는 로그 위치를 적으세요. 표본 실습에는 범위와 근거를 채우는 버튼이 있습니다.
4. 마지막 탭에서 원문과 각 담당의 증거를 다시 대조하세요. 미해결 항목이 있으면 해당 담당으로 돌아갑니다. 기본 FINAL은 필수 검사가 모두 통과하면 독립 판정과 근거를 입력해 완료하거나 반려할 수 있습니다. VERIFY_ONLY에서 VERIFIED를 선택하면 근거를 확인한 FAIL도 불일치 보고서로 마칠 수 있습니다. **회차 보고서 .md**로 결과를 내려받으세요.
5. 입력이 바뀌면 기존 회차는 STALE로 남습니다. **새 회차로 이어가기**를 이용하세요. [수동·복구](docs/index.html#manual)에서는 기존 작업의 종료와 잠금 해제 근거를 확인한 후 수동 인계서를 작성합니다.

상단 **진행 저장**으로 JSON 파일을 내려받고 **불러오기**로 이어가세요. 파일에는 원문과 증거가 들어 있으므로 공개 폴더와 Git 밖에 보관하세요. 탭을 닫으면 저장하지 않은 내용은 사라집니다. 브라우저 기록은 수동·모의 진행용이며 CLI의 requests 이력에 자동으로 합쳐지지 않습니다. 새 진행 파일은 버전 2입니다. 버전 1은 이전 회차를 STALE 이력으로 보관하고 담당과 승인을 다시 선택합니다.

### 입력이나 불러오기가 막힐 때

| 화면에서 보이는 현상 | 확인할 내용 |
| --- | --- |
| 요청문 미리 보기가 보이지 않음 | **요청문 확인**을 누르면 고칠 항목으로 이동합니다. 인수 조건이 중복되면 빈 줄을 포함해 표시한 두 행 중 하나만 남기세요. 앞뒤 공백은 무시합니다. |
| JSON을 읽을 수 없거나 저장 버전·역할 구성이 다름 | **진행 저장**으로 받은 `orca-progress.json`과 저장 당시의 안내서를 사용하세요. 회차 보고서(.md)는 결과 공유용입니다. |
| 회차 정보나 요청문이 입력과 일치하지 않음 | 현재 탭에서 먼저 진행 내용을 저장하세요. 파일 검사를 통과하지 못하면 현재 회차와 판정은 유지됩니다. 원래 저장한 파일로 다시 시도하고 불러온 뒤 최종 근거를 다시 대조하세요. |

## 처음 맡기는 순서

Planning이 원문과 인수 조건을 정리합니다. Contract가 문서를 읽고 결과와 문단을 기록합니다. Planning은 원문을 다시 열어 결과와 대조합니다. 실제로 검증을 맡길 때는 새 대화를 열고 원문, 허용 범위와 증거를 전달하세요. 모의 실습만으로 대화 분리나 실제 연동을 확인할 수 없습니다.

실제 담당자에게 [공통 지침](AGENTS.md)과 [기본 규칙](rules/common.md)을 먼저 전달하세요. Claude에는 [추가 지침](CLAUDE.md)을 함께 전달합니다.

1. [범위](rules/scope.md), [인계](rules/handoff.md), [승인](rules/approval.md), [복구](rules/recovery.md)
2. [기본 프로필](config/profiles/minimal.json), [실행 순서](config/workflow.json), [완료 조건](config/gates.json), [결과 형식](config/result.schema.json)
3. [빠른 명령](commands/quick.md)과 [계획](templates/plan.md) · [요청](templates/request.md) · [결과](templates/result.md) · [검증](templates/verify.md) · [인계](templates/handoff.md) 양식
4. 해당 회차의 원문, 검사 기준과 증거. 이전 대화의 완료 문구만으로 진행하지 마세요.

## 내 프로젝트에 맞추기

- 프로필의 roles에서 id, name, scope, executor, targets, modes를 수정합니다. targets의 alias는 저장소 별칭이고 path는 허용 상대 경로입니다. 한 역할에 대상을 더하거나 같은 폴더를 여러 역할이 공유할 수 있습니다. 연결 정보와 비밀값은 공개 프로필에 넣지 마세요.
- workflow의 sequence에서 role은 roles의 0부터 시작하는 위치입니다. 기본 검토는 review 역할의 첫 대상 폴더에서 samples 두 파일을 읽습니다. 공개 표본은 examples/minimal 아래에 유지하고 실제 프로젝트 대상은 별도로 추가하세요. 공개 표본을 교체하려면 생성기의 파일 허용 목록과 검사 기대값도 함께 검토하세요.
- 검사는 Markdown 2단계 제목 아래에서 항목명과 콜론 뒤에 내용이 있는 문단을 찾습니다. gates에서 section, required와 후속 작업별 dependencies를 함께 조정하세요.
- [요청문 작성](docs/index.html#execute)에서 VERIFY_ONLY는 읽기 전용, PLAN_ONLY는 계획과 초안까지입니다. AUTO는 후보가 하나일 때 또는 원문에 저장소 별칭이 있을 때 선택을 제안합니다. HYBRID와 MANUAL은 직접 선택한 대상 안에서만 진행합니다. 모드를 바꾸면 대상과 검증 범위를 다시 정하세요. FULL도 승인된 범위만 다루며 PUBLISH_ONLY는 게시 대상과 승인 근거를 요구합니다. 어떤 모드도 실제 작업이나 게시를 시작하지 않습니다.
- 선택한 프로필의 지원 모드만 표시됩니다. [선택 예제](examples/)의 platform 폴더가 있으면 가이드 첫 단계에서 확장 프로필을 열 수 있습니다. 실제 저장소를 받지 않아도 됩니다. 이 폴더를 제외한 사본에서는 아래 명령으로 가이드를 다시 만드세요.

### 원본을 고치고 가이드 갱신하기

예를 들어 `commands/quick.md`의 검토 문장에 “문단 번호도 포함해 주세요”를 추가하세요. `{role}`, `{scope}`, `{targets}`는 프로필 값으로 채워집니다. 아래 첫 명령으로 실행 도구의 문장을 확인하고 가이드도 갱신하세요.

```sh
python -B tools/demo.py --case commands
python -B tools/build_docs.py
python -B tools/build_docs.py --check
```

수정 직후 생성 전에 검사하면 불일치가 나와야 합니다. 생성 후에는 “가이드 일치”가 나옵니다. 검사만 실행하면 임시 폴더에서 생성하고 누락·차이·불필요한 파일을 보고합니다. 알 수 없는 추가 파일은 직접 검토하세요. 원본은 guide/index.template.html, guide/steps, guide/app.js, guide/plan.js, guide/session.js, guide/storage.js, guide/style.css, guide/images와 공개 설정·명령·양식·표본입니다. Git에는 원본과 생성한 docs 전체를 함께 보관합니다. 화면과 역할을 바꿀 때 그림과 대체 텍스트도 대조하세요.

## 여러 저장소에서 실패와 부분 재검증 연습하기

[확장 예제](docs/examples/platform/index.html#execute)에서 IMPLEMENT_ONLY를 선택하고 원문에 `user-web admin-web api-gateway`를 적으세요. AUTO가 제안한 세 대상을 확인합니다. 실제 제품을 수정하지 않는 모의 연습입니다.

1. 인수 조건을 세 줄로 입력합니다. 예를 들어 사용자 공개 시점, 관리자 표시, 라우팅을 각 담당에 하나씩 배정하세요. AC와 CHECK는 입력 순서로 부여되며 해당 회차의 계획에 고정됩니다.
2. 대상별 파일과 선행 근거를 적고 두 번째 담당의 선행 검토에 첫 번째를 선택합니다. 세 번째는 독립 작업으로 둡니다. 실제 업무에서는 계획상 의존성이 있는 경우에만 선행을 지정하세요.
3. 별도 대화에서 예상 결과와 범위를 대조한 기록을 입력하세요. 실습 기록에는 모의임을 표시합니다. 회차를 시작하고 범위를 확정하면 담당별로 해당 검사만 나타납니다.
4. 첫 담당의 FAIL 근거를 입력하면 두 번째가 대기하고 세 번째는 진행할 수 있습니다. 독립 검사를 마치고 첫 담당의 허용된 보완 결과를 대조한 뒤 두 번째로 진행하세요.
5. 선행 근거를 다시 수정하면 의존하는 기록만 STALE로 바뀝니다. 공통 범위를 변경하면 모든 검사를 다시 확인합니다. 기존 근거는 이전 기록에 보존됩니다. 실제 발행 후 범위가 달라졌다면 새 회차를 연결하세요.

## 회차와 복구

검토 근거는 해당 제목 아래의 본문에서 확인합니다. 다음 1·2단계 제목부터는 다른 절이며, HTML 주석과 백틱·물결표로 감싼 코드 블록은 근거에서 제외합니다. 화면에서 독립 검증을 반려한 직후에도 판정과 반려 근거를 저장하고 불러올 수 있습니다. 앞 단계 자료를 수정하면 이전 판정을 다시 확인하세요.

`requests/<ID>/runs/RUN-NNN/`의 request.json은 원문·요청문·대상·허용 변경·인수 조건, report.json은 보고 완료와 개별 검사, evidence.json은 근거, verification.json은 대조 결과와 후속 작업별 보류 사유입니다. 요청 ID는 READ-001처럼 대문자로 시작하고 숫자나 대문자로 된 그룹을 하이픈으로 연결합니다. 회차는 RUN-001부터 RUN-999까지입니다.

```sh
python -B tools/demo.py --case recheck --request-id READ-001 --round RUN-001
python -B tools/demo.py --case concurrency
```

모의 회차에서 보고서 저장 후 `verification.json`을 쓰기 전에 중단됐다면 같은 ID로 재검사하세요. 요청·보고서·근거와 원본 지문을 대조한 뒤 누락된 결과만 처음 한 번 복구합니다. 이미 결과가 있으면 원본을 보존하고 별도 recheck 파일을 만듭니다.

모의 CLI는 기본적으로 FINAL을 사용합니다. 정상·결함 두 표본의 판정이 예상과 일치하면 실습 자체는 종료 코드 0입니다. `python -B tools/demo.py --case handoff --endpoint VERIFIED`는 결함 표본의 FAIL을 보존하고 COMPLETE_WITH_DISCREPANCY로 종료합니다(코드 3). 재검사는 기존 회차의 종료점을 유지합니다. NOT_RUN·STALE 또는 누락된 필수 검사가 있으면 완료할 수 없습니다.

PASS만 통과입니다. FAIL은 실패, NOT_RUN은 미실행, STALE은 입력 변경을 뜻합니다. 원문이나 문서가 달라졌다면 새 회차에서 다시 확인하세요. 같은 결과를 중복 제출하지 마세요. 실제 게시를 검토할 때는 승인 기록과 게시 ID, 대상과 파일 지문을 모두 대조하세요.

동시성 실습은 임시 폴더에서 별칭을 실제 경로로 바꾸고 정규화한 후 SQLite 고유 키로 파일을 선점합니다. 독립 경로는 각각 쓰고 같은 경로에서는 소유자와 대기 사유를 보여 줍니다. 같은 잠금 저장소를 사용하는 도구에만 적용됩니다. 직접 편집이나 다른 프로그램의 쓰기를 막지 않습니다. 소유자를 확인하기 전에 잠금을 해제하거나 재시도하지 마세요.

## 선택 사항인 Orca 연결

[공식 CLI](https://orca.dev/docs/cli/overview)와 [Orchestration](https://orca.dev/docs/cli/orchestration)의 조회 절차를 [연결 확인](docs/index.html#connect)에 정리했습니다. 설치된 1.4.320의 조회 명령과 필드를 기준으로 작성했습니다. 실제 배정 후 연결은 별도 확인이 필요합니다. 설치한 환경에서 도움말로 지원 명령을 먼저 확인하고 버전과 상태를 기록하세요. [Worktrees](https://orca.dev/docs/model/worktrees)와 [Multi-repo](https://orca.dev/docs/model/multi-repo-projects)를 참고해 작업 공간 ID, 실제 폴더와 구성원별 경로를 대조하세요.

1. config/local.example.json을 config/local.json으로 복사하세요. version에 설치 버전, workspaces에 별칭별 절대 폴더, selectors에 별칭별 고유 작업 공간 ID, executors에 역할 ID별 실행자를 기록하세요. 실제 연결값은 이 파일에서만 읽습니다. 공개 프로필이 프로젝트·저장소 매핑을 겸합니다. 같은 별칭은 같은 실제 폴더여야 합니다.
2. 저장소 루트에서 `python -B tools/demo.py --case connection`을 실행하세요. 확장 프로필은 `--profile platform`을 추가하세요. 기본 예제에서 `executors.reader`는 Contract 역할에 허용된 실행자, `selectors.sample`은 작업 공간 ID, `workspaces.sample`은 해당 폴더의 절대 경로입니다. 표시된 항목을 수정하고 다시 검사하세요. ‘목록 미확인’은 로컬 설정을 읽었지만 실시간 목록은 조회하지 않았다는 뜻입니다. [연결 확인](docs/index.html#connect)에 표시된 다음 항목부터 직접 대조하세요. 후보가 하나로 정해지지 않거나 경로가 다르면 자동 배정을 보류하세요.
3. 기존 Run의 run_id, Task의 task_id, 배정 시도의 dispatch_id를 업무 회차와 구분해 기록하세요. 가이드의 상태 조회로 결과를 회수하고 현재 배정과 응답 ID를 맞춥니다. 모의 식별자는 MOCK으로 시작합니다. 상태가 불분명하면 추가 실행을 멈추고 [수동 인계](docs/index.html#manual)로 같은 검사를 적용하세요.

### 실제 로컬 연결과 제출 자료 대조

`tools/orca_check.py`는 Python 표준 라이브러리로 Orca 조회 명령만 호출합니다. `ORCA_CLI_COMMAND`에는 필요할 때 실행 파일 경로 하나를 지정하세요. 기본값은 Windows·macOS에서 orca, Linux에서 orca-ide입니다. 버전과 로컬 환경, 보관 상태, worktree 목록과 상세, 실행자 설치 여부, 터미널과 세션을 대조합니다. 실제 실행자는 [허용 목록](config/workers.json)에서 확인합니다. 생략 시 claude이며 미허용 값으로 대신 실행하지 않습니다.

```sh
python -B tools/orca_check.py check --role reader --alias sample
```

`check`는 연결만 조회합니다. 기존 Run·Worker 목록이 잘렸거나 연결이 불분명하면 배정을 보류하세요. 이 도구는 Worker를 시작하거나 메시지를 읽음 처리하지 않습니다. [운영 규칙](rules/orchestration.md)에 따라 기존 작업 종료와 미회수 결과, 발행 승인을 확인한 뒤 다음 절차를 사용하세요.

1. 각 담당 단위는 `requests/<ID>/runs/RUN-NNN/units/<role>/<alias>/`에 둡니다. [task.json](templates/task.json)을 복사하여 원문, 별도 계획 검토와 발행 승인 근거, 입력 파일, 허용 파일, 검사 기대값·명령·검증기를 적습니다. 예시의 빈 승인 필드는 그대로 사용할 수 없습니다. PLAN_ONLY는 발행하지 않습니다.
2. 입력 경로는 로컬 연결 폴더 기준의 기존 상대 파일입니다. 필요한 선행 결과가 있으면 requires 배열에 같은 회차의 `{"role":"reader","alias":"sample","handoff_hash":"선행 handoff.json의 SHA-256"}` 형태로 추가하세요. 실제 해시를 사용합니다. 직접 선행 결과의 통과 여부, 계획과 입력 지문을 다시 확인합니다.
3. 아래 PowerShell 예시에서 실제 ID로 교체합니다. capture는 배정 직전에 한 번, bind는 사용자가 별도로 승인해 시작한 기존 Worker가 살아 있고 새 세션 ID가 확인된 시점에 실행합니다. 같은 흐름을 새 검증자에게 반복합니다. 두 역할 모두 같은 대상에서 검증합니다. 명령 사이에 실제 배정과 결과 회수가 필요합니다.

```powershell
$unit = @('--role','reader','--alias','sample','--request-id','READ-010','--round','RUN-001')
python -B tools/orca_check.py capture @unit
# 별도로 승인된 작업자 배정 직후
python -B tools/orca_check.py bind @unit --run-id RUN_ID --task-id WORK_TASK --dispatch-id WORK_DISPATCH
# 작업자 보고를 회수한 뒤 검증자 배정 직전
python -B tools/orca_check.py capture @unit --stage verifier
# 별도 검증자 배정 직후
python -B tools/orca_check.py bind @unit --stage verifier --run-id RUN_ID --task-id VERIFY_TASK --dispatch-id VERIFY_DISPATCH
```

4. [결과 양식](templates/worker-result.json)을 기준으로 Planning이 해당 폴더에 worker-result.json, verifier-result.json을 각각 저장합니다. 각 bind 기록과 일치하는 ID·세션·task_hash, 현재 파일별 SHA-256, 실제 변경과 CHECK별 결과를 적습니다. 증거 파일은 각각 evidence/worker, evidence/verifier 아래에 두고 file에는 그 폴더 기준 상대 경로를 적습니다. PASS는 명령 성공과 기대값 일치가 필요합니다. FAIL에는 실패한 단언을, REUSED에는 확인된 출처를 적습니다. VERIFY_ONLY는 변경 0건이며 검증자도 파일을 변경할 수 없습니다.
5. PUBLISH_ONLY에는 task.json의 publication_file과 approval 객체(target, id, reason, path, hash)가 필요합니다. 작업자 결과의 publication에는 같은 target, id, 실제 절대 경로 path와 SHA-256 hash를 제출합니다. 지정된 파일을 읽어 확인하며 게시를 수행하지 않습니다.
6. `python -B tools/orca_check.py collect @unit`은 두 제출 파일을 대조해 handoff.json을 한 번만 기록합니다. 단위 통과 0, 보류·오류 1, 검증 전용 불일치 보고 3입니다. 잘못된 명령줄 인수는 2입니다. 결과가 불명확하거나 세션이 사라지면 중복 실행하지 말고 수동 인계로 전환하세요.

배정 전후의 파일 비교는 등록된 기존 파일만 다룹니다. 미등록·신규·삭제 파일과 실제 작업 트리 전체의 변경 여부는 별도 diff로 확인하세요. 입력된 승인 사유, 로컬 제출 파일의 작성자, 로그에 담긴 단언의 타당성은 독립 검토자가 대조해야 합니다. 도구가 실제 메일을 수집하거나 최종 업무 승인을 대신하지 않습니다. 브라우저의 모의 진행 JSON과 실제 제출 양식은 별도로 관리합니다.

## 자체 검사와 공개 준비

- `python -B tests/operations.py`는 격리된 연결·세션·결과·선행 조건을 검사합니다. `node tests/plan.cjs`는 전용 Linux Chromium에서 범위 변경, 담당 분리, 실패·재검증과 불일치 보고를 확인합니다.

- `python -B tests/acceptance.py`는 임시 사본에서 정상·결함, 두 프로세스의 충돌, 선택 예제, 승인과 생성 결과를 검사합니다.
- 설치된 AgentBrowserRuntime과 Node가 있는 환경에서는 `node tests/browser.cjs`로 생성본을 전용 Linux Chromium 컨텍스트에서 검사합니다. 환경 변수 CHECK_VARIANT_BROWSER를 1로 설정한 뒤 Python 검사도 실행하면 변경 사본의 요청문까지 확인합니다. 실행할 수 없는 검사는 NOT_RUN으로 남기세요.
- 공개 전에는 로컬 설정, 이력, 로그, 자격 증명과 출력이 Git 대상에서 빠졌는지 확인하세요. 소유자가 라이선스와 공개 범위를 결정한 뒤 공개할 원본과 docs를 기본 브랜치에 함께 반영하세요.
- GitHub의 저장소 설정에서 **Pages → Deploy from a branch → 기본 브랜치 → /docs → Save** 순으로 설정하세요. 생성된 주소에서 기본·선택 링크와 복사를 확인한 다음 **Settings → General → Template repository**를 선택하세요. 공개와 원격 설정은 이 실습에서 수행하지 않습니다.
