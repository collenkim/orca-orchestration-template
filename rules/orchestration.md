# 배정과 검증

1. Planning은 원문, 종료점과 수정 권한을 고정하고 실제 대상의 지침을 확인한다. 별도 검토자가 계획의 누락·중복과 기대값을 대조한다.
2. 사용자의 해당 회차 발행 승인, 선행 증거, 실행자와 작업 경로를 확인한다. 미확인·실행 중·미회수 건을 먼저 조사한다. 자동 배정과 임의 실행자 대체를 금지한다.
3. open으로 계획을 고정하고 배정 직전 capture와 직후 bind에서 runtimeId, worktreeId와 paneKey별 tabId·leafId를 대조한다. orcaSessionId는 소문자 UUID에 orca_session_id: 접두어를 한 번만 붙인다. 새 터미널과 새 leafId, 새 세션이 함께 필요하다. 목록 잘림, 중복, 기존 터미널의 지연 보고와 런타임 변경은 보류한다.
4. 별도 검증자는 선행 보고를 읽기 전 검사별 기대값과 반례를 기록한다. 배정별 EXPECT 질문과 파일 SHA-256을 freeze로 고정한다. 계획과 다른 표현은 조건별 인용과 별도 판정을 대조한다.
5. worker-show와 Run의 최근 inbox 50건에서 Worker 터미널, 발신·수신, Run·Task·Dispatch, payload와 worker_done 성공을 확인한다. 중복·누락·순서 미확인은 보류한다. collect의 RESULT OK와 코드 0을 확인한 경우만 같은 지문으로 --write --proof를 한 번 실행한다. 회수와 close를 구분한다.
