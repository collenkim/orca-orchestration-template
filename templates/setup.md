# {role} 초기 설정 점검
담당 범위: {scope}
대상: {targets}
실행자: {executor}
{profile}의 역할과 실제 작업 폴더를 대조해 주세요. AGENTS.md와 rules/common.md부터 범위·배정·선행·인계·승인·복구 규칙을 확인하세요.
config/workflow.json의 순서와 config/gates.json의 검사 기준, config/result.schema.json의 결과 필드를 확인해 주세요.
누락된 파일과 불일치, 확인할 수 없는 연결을 구분해 보완 계획만 반환하세요. 기존 설정을 덮어쓰거나 Worker를 시작하지 마세요.
