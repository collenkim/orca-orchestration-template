# 복구

진행 중인 배정과 잠금 소유자를 확인한다. 중복 제출, 임의 해제와 자동 재시도를 금지한다. 상태를 확인할 수 없으면 실행을 멈추고 수동으로 증거를 대조한다. status로 state.json의 담당과 배정별 회수 여부를 확인한다. capture 후 bind가 없으면 기존 배정부터 확인하고 임의 종료하지 않는다. 미회수 건은 worker-show에서 terminated가 확인되고 사유와 중단 승인이 있을 때만 close --close blocked로 종료한다. completion.json이 생긴 뒤 다음 open에서 --parent로 직전 회차를 지정한다. 이전 회차는 보존한다.
