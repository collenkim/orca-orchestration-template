"""담당과 별도 검증자가 제출한 자료를 승인된 단위별로 대조한다."""
from pathlib import Path
import re

from handoff import decide, digest, load, outcome, publication, validate, write
from model import inside, require


def files(plan, root):
    return {name:digest(inside(root, name, exact=True)) for name in plan["inputs"]}


def dependencies(run, plan, local):
    seen = set()
    require(isinstance(plan["requires"], list), "선행 목록 오류")
    for item in plan["requires"]:
        key = (item["role"], item["alias"])
        require(all(re.fullmatch(r"[\w-]+", name) for name in key)
                and key != (plan["role"], plan["alias"]) and key not in seen, "선행 담당 오류")
        seen.add(key)
        prior = inside(run, "units/" + "/".join(key), exact=True)
        path = inside(prior, "handoff.json", exact=True)
        gate = load(path)
        require(digest(path) == item["handoff_hash"] and gate["outcome"] == "COMPLETE"
                and gate["verification"] == "PASS" and not gate["blocked_by"]["다음 인계"]
                and all(gate[k] == plan[k] for k in ("request_id", "round"))
                and (gate["role"], gate["alias"]) == key, "선행 인계 미통과")
        task = inside(prior, "task.json", exact=True)
        root = Path(local["workspaces"][key[1]])
        require(root.is_absolute() and str(root.resolve()) == gate["path"]
                and digest(task) == gate["task_hash"] and files(load(task), root) == gate["inputs"],
                "STALE · 선행 입력 변경")


def validate_plan(plan, role):
    require(plan["mode"] in role["modes"] and plan["mode"] != "PLAN_ONLY", "발행 불가 모드")
    require(plan["endpoint"] == "FINAL" or
            (plan["mode"] == "VERIFY_ONLY" and plan["endpoint"] == "VERIFIED"), "종료점 오류")
    for key in ("original", "plan_review", "issue_approval", "exclude"):
        require(isinstance(plan[key], str) and plan[key].strip(), "근거 필요 " + key)
    require(isinstance(plan["inputs"], list) and plan["inputs"]
            and len(plan["inputs"]) == len(set(plan["inputs"])), "원본 경로 누락 또는 중복")
    require(isinstance(plan["allowed"], list) and set(plan["allowed"]) <= set(plan["inputs"]),
            "허용 파일 오류")
    if plan["mode"] == "PUBLISH_ONLY":
        require(plan["publication_file"] in plan["inputs"] and plan["approval"].get("reason","").strip(),
                "게시 승인 대상 누락")
    if plan["mode"] in ("VERIFY_ONLY", "PUBLISH_ONLY"):
        require(not plan["allowed"], "읽기 전용 범위 오류")
    require(isinstance(plan["checks"], dict) and plan["checks"], "검사 없음")
    for key, check in plan["checks"].items():
        require(key.startswith("CHECK-") and check["ac"].startswith("AC-")
                and all(check[k].strip() for k in ("expected", "validator", "command")),
                "검사 계획 누락")


def collect(unit, plan, local):
    root = Path(local["workspaces"][plan["alias"]])
    task_hash = digest(inside(unit, "task.json", exact=True))
    require(root.is_absolute() and root.is_dir(), "실제 대상 폴더 확인 필요")
    current = files(plan, root)
    receipts, results = [], []
    observed = {}
    for stage in ("worker", "verifier"):
        before = load(inside(unit, stage + "-before.json", exact=True))
        receipt = load(inside(unit, stage + "-bind.json", exact=True))
        result = load(inside(unit, stage + "-result.json", exact=True))
        validate(result)
        require(all(isinstance(receipt[k], str) and receipt[k].strip()
                    for k in ("run_id", "task_id", "dispatch_id", "session", "runtime")), "배정 식별자 누락")
        require(before["task_hash"] == receipt["task_hash"] == result["task_hash"] == task_hash
                and before["runtime"] == receipt["runtime"] and before["path"] == str(root.resolve())
                and before["worktree"] == local["selectors"][plan["alias"]].removeprefix("id:"),
                "STALE · 계획 또는 연결 변경")
        require(result["report_complete"] is True and result["mock"] is False
                and all(result[k] == plan[k] for k in ("request_id", "round", "role", "alias"))
                and all(result[k] == receipt[k] for k in ("run_id", "task_id", "dispatch_id", "session")),
                "다른 배정 또는 미완료 보고")
        require(result["inputs"] == current, "STALE · 결과 제출 후 입력 변경")
        require(set(before["inputs"]) == set(current), "원본 목록 불일치")
        changed = {k for k,v in current.items() if before["inputs"][k] != v}
        require(isinstance(result["changes"], list) and set(result["changes"]) == changed
                and changed <= set(plan["allowed"]), "실제 변경 또는 허용 범위 불일치")
        if stage == "verifier":
            require(not changed, "검증 중 변경")
        elif plan["mode"] not in ("VERIFY_ONLY", "PUBLISH_ONLY"):
            require(changed, "무변경 근거 별도 검토 필요")
        require(set(result["checks"]) == set(plan["checks"]), "필수 검사 누락 또는 초과")
        for key, spec in plan["checks"].items():
            check = result["checks"][key]
            require(all(check[k] == spec[k] for k in ("ac", "expected", "validator", "command"))
                    and check["status"] in ("PASS", "FAIL", "NOT_RUN", "STALE")
                    and check["reason"].strip(), "검사 계획 또는 상태 불일치")
            if check["status"] in ("PASS", "FAIL"):
                require(check["actual"].strip() and type(check["exit_code"]) is int
                        and check["mode"] in ("EXECUTED", "REUSED"), "실행 근거 누락")
                if check["mode"] == "REUSED":
                    require(check.get("reuse_source", "").strip(), "재사용 출처 없음")
                if check["status"] == "PASS":
                    require(check["exit_code"] == 0 and check["actual"] == spec["expected"], "기대 결과 불일치")
                else:
                    require(check["actual"] != spec["expected"] and check["assertion"].strip(),
                            "검출 단언 미확인")
                evidence = inside(inside(unit, "evidence/" + stage, exact=True), check["file"], exact=True)
                require(evidence.is_file() and evidence.stat().st_size and digest(evidence) == check["hash"],
                        "증거 누락 또는 변경")
            if stage == "verifier":
                require(observed[key]["status"] == check["status"], "독립 검증 결과 불일치")
            observed[key] = check
        receipts.append(receipt)
        results.append(result)
    first, second = receipts
    require(first["session"] != second["session"] and first["dispatch_id"] != second["dispatch_id"]
            and first["task_id"] != second["task_id"] and first["runtime"] == second["runtime"],
            "세션 분리 미확인")
    if plan["mode"] == "PUBLISH_ONLY":
        target = inside(root, plan["publication_file"], exact=True)
        require(plan["publication_file"] in current, "게시 대상 미등록")
        publication(plan["approval"], results[0]["publication"], target)
    keys = list(plan["checks"])
    gate = decide(observed, {"required":keys, "dependencies":{"다음 인계":keys}})
    status = outcome(gate, plan["mode"], plan["endpoint"])
    require(task_hash == digest(unit / "task.json") and files(plan, root) == current, "STALE · 취합 중 입력 변경")
    write(unit / "handoff.json", dict(task_hash=task_hash, outcome=status, bindings=receipts, inputs=current,
                                      request_id=plan["request_id"], round=plan["round"], role=plan["role"],
                                      alias=plan["alias"], path=str(root.resolve()), **gate))
    print("담당 단위 증거 대조 ·", status)
    return {"COMPLETE":0, "COMPLETE_WITH_DISCREPANCY":3, "BLOCKED":1}[status]
