"""담당과 별도 검증자가 제출한 자료를 승인된 단위별로 대조한다."""
from pathlib import Path
import re

from handoff import decide, digest, load, outcome, publication, validate, write
from model import config, inside, require
from expectations import conditions, fingerprint, independent
from receipts import inbox, completed

EARLY = {"PLAN","REVIEWED","ISSUED"}


def validators(plan,root):
    for key,spec in plan["checks"].items():
        path = inside(root,spec["validator"],exact=True)
        require(path.is_file() and digest(path)==spec["validator_sha256"],
                "STALE · 검사기 변경 · NOT_RUN "+key)


def log_proof(unit,stage,item):
    path = inside(inside(unit,"evidence/"+stage,exact=True),item["file"],exact=True)
    require(path.is_file() and path.stat().st_size and digest(path)==item["hash"],"증거 누락 또는 변경")
    return path


def controls(unit,stage,check,spec):
    normal, defect = check["normal"], check["defect"]
    require(type(normal["exit_code"]) is int and normal["exit_code"] == 0 and
            type(defect["exit_code"]) is int and defect["exit_code"] == 1 and
            defect["assertion"] == spec["defect_assertion"], "검사기 정상·결함 단언 미확인")
    good = log_proof(unit,stage,normal)
    bad = log_proof(unit,stage,defect)
    require(not good.samefile(bad) and spec["defect_assertion"] in bad.read_text(encoding="utf-8"),
            "결함 검출 근거 없음")


def current_gate(unit,root,filename="handoff.json"):
    gate = load(inside(unit,filename,exact=True))
    require(gate.get("proof")==fingerprint({k:v for k,v in gate.items() if k!="proof"}),
            "STALE · 회수 결과 변경")
    for name,sha in gate["sources"].items():
        require(digest(inside(unit,name,exact=True))==sha,"STALE · 제출 자료 변경")
    plan = load(inside(unit,"task.json",exact=True))
    validators(plan,root)
    require(gate["inputs"]==files(plan,root) and gate["path"]==str(root.resolve()),"STALE · 선행 입력 변경")
    require(not (unit/"defect.json").exists(),"미해결 검사기 결함")
    return gate


def files(plan, root):
    return {name:digest(inside(root, name, exact=True)) for name in plan["inputs"]}


def dependencies(run, plan, local):
    seen = set()
    hashes = {}
    require(isinstance(plan["requires"], list), "선행 목록 오류")
    for item in plan["requires"]:
        key = (item["role"], item["alias"])
        require(all(re.fullmatch(r"[\w-]+", name) for name in key)
                and key != (plan["role"], plan["alias"]) and key not in seen, "선행 담당 오류")
        seen.add(key)
        prior = inside(run, "units/" + "/".join(key), exact=True)
        path = inside(prior, "handoff.json", exact=True)
        gate = load(path)
        require(("handoff_hash" not in item or digest(path) == item["handoff_hash"]) and gate["outcome"] == "COMPLETE"
                and gate["verification"] == "PASS" and not gate["blocked_by"]["다음 인계"]
                and all(gate[k] == plan[k] for k in ("request_id", "round"))
                and (gate["role"], gate["alias"]) == key, "선행 인계 미통과")
        task = inside(prior, "task.json", exact=True)
        root = Path(local["workspaces"][key[1]])
        require(root.is_absolute() and str(root.resolve()) == gate["path"]
                and digest(task) == gate["task_hash"] and files(load(task), root) == gate["inputs"],
                "STALE · 선행 입력 변경")
        current_gate(prior, root)
        hashes["/".join(key)] = digest(path)
    return hashes


def validate_plan(plan, role):
    end = plan["endpoint"]
    require(plan["mode"] in role["modes"], "발행 불가 모드")
    require(end in config("config/workflow.json")["endpoints"][plan["mode"]], "종료점 오류")
    required = ["original","exclude"]
    if end != "PLAN" and plan["mode"] != "VERIFY_ONLY":
        required.append("plan_review")
    if end not in ("PLAN","REVIEWED"):
        required.append("issue_approval")
    for key in required:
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
        conditions(check)
        if "exception" in check:
            ex = check["exception"]
            require(plan["mode"]=="VERIFY_ONLY" and ex["round"]==plan["round"] and ex["approval"].strip()
                    and ex["registered"]=="NOT_RUN" and ex["reason"].strip()
                    and ex["check"]==key and ex["validator_sha256"]==check["validator_sha256"],
                    "검사기 예외 승인 불일치")
        if end not in ("PLAN","REVIEWED"):
            require(re.fullmatch(r"[a-f0-9]{64}",check["validator_sha256"]) and check["defect_assertion"].strip(),
                    "검사기 지문 또는 결함 단언 누락")
        require(key.partition("-")[0] in role["check_prefixes"] and re.fullmatch(r"[\w]+-[\w-]+",key)
                and check["ac"].startswith("AC-")
                and all(check[k].strip() for k in ("expected", "validator", "command")),
                "검사 계획 누락")


def assess(unit,plan,local,query,final=False):
    """Read-only. The fingerprint covers every submitted file and the matched delivery."""
    root = Path(local["workspaces"][plan["alias"]])
    require(root.is_absolute() and root.is_dir(), "실제 대상 폴더 확인 필요")
    require(plan["endpoint"] not in EARLY, "담당 실행 전 종료점")
    require(not (unit/"defect.json").exists(), "미해결 검사기 결함")
    validators(plan,root)
    run = unit.parents[2]
    predecessors = dependencies(run,plan,local)
    current = files(plan,root)
    inputs_sha = fingerprint(current)
    sources = {}

    def read(name):
        path = inside(unit,name,exact=True)
        sources[name] = digest(path)
        return load(path)

    require(read("task.json")==plan, "STALE · 계획 변경")
    task_hash = sources["task.json"]
    bindings, deliveries, observed = [], [], {}
    if final:
        require(plan["endpoint"]=="FINAL", "최종 검토 범위 아님")
        approval_sha = digest(inside(run,"final-approval.json",exact=True))
        prior = read("handoff.json")
        require(current_gate(unit,root)==prior and prior["outcome"]=="COMPLETE", "선행 검증 보류")
        bindings.extend(prior["bindings"])
    for stage in (("final",) if final else ("worker","verifier")):
        before = read(stage+"-before.json")
        if final:
            require(before["approval_sha256"]==approval_sha, "STALE · 최종 검토 승인 변경")
        require(before["predecessors"] == predecessors, "STALE · 선행 결과 변경")
        receipt = read(stage+"-bind.json")
        result = read(stage+"-result.json")
        validate(result)
        require(all(isinstance(receipt[k],str) and receipt[k].strip()
                    for k in ("run_id","task_id","dispatch_id","session","runtime")), "배정 식별자 누락")
        require(before["task_hash"] == receipt["task_hash"] == result["task_hash"] == task_hash
                and receipt["baseline_hash"]==sources[stage+"-before.json"]
                and before["runtime"] == receipt["runtime"] and before["path"] == str(root.resolve())
                and before["worktree"] == receipt["worktree"] == local["selectors"][plan["alias"]].removeprefix("id:")
                and before["agent"]==receipt["agent"], "STALE · 계획 또는 연결 변경")
        require(result["report_complete"] is True and result["mock"] is False
                and all(result[k]==plan[k] for k in ("request_id","round","role","alias"))
                and result["session_id"]==receipt["session"]!=before["coordinator"]
                and all(result[k]==receipt[k] for k in ("run_id","task_id","dispatch_id")),
                "다른 배정 또는 미완료 보고")
        require(all(all(receipt[k]!=b[k] for k in ("session","dispatch_id","task_id"))
                    and receipt["runtime"]==b["runtime"] for b in bindings), "세션 분리 미확인")
        require(result["inputs"]==current and set(before["inputs"])==set(current), "STALE · 결과 제출 후 입력 변경")
        changed = {k for k,v in current.items() if before["inputs"][k]!=v}
        require(set(result["changes"])==changed and changed<=set(plan["allowed"]), "실제 변경 또는 허용 범위 불일치")
        if stage!="worker":
            require(not changed, "검증 중 변경")
        elif plan["mode"] not in ("VERIFY_ONLY","PUBLISH_ONLY"):
            require(changed, "무변경 근거 별도 검토 필요")
        require(set(result["checks"])==set(plan["checks"]), "필수 검사 누락 또는 초과")
        for key,spec in plan["checks"].items():
            check = result["checks"][key]
            require(all(check[k]==spec[k] for k in ("ac","expected","validator","validator_sha256","command"))
                    and check["input_sha256"]==inputs_sha, "검사 계획 또는 입력 불일치")
            if check["status"] in ("PASS","FAIL"):
                require(check["actual"].strip() and type(check["exit_code"]) is int
                        and check["mode"] in ("EXECUTED","REUSED"), "실행 근거 누락")
                if check["mode"]=="REUSED":
                    require(check.get("reuse_source","").strip(), "재사용 출처 없음")
                if check["status"]=="PASS":
                    require(check["exit_code"]==0 and check["actual"]==spec["expected"], "기대 결과 불일치")
                else:
                    require(check["exit_code"] in (0,1) and check["actual"]!=spec["expected"]
                            and check["assertion"].strip(), "실행 오류는 NOT_RUN · 검출 단언 미확인")
                controls(unit,stage,check,spec)
                for log in (check,check["normal"],check["defect"]):
                    path = log_proof(unit,stage,log)
                    sources[path.relative_to(unit).as_posix()] = log["hash"]
            if stage=="verifier":
                require(observed[key]["status"]==check["status"], "독립 검증 결과 불일치")
            observed[key] = check
        if stage=="worker" and plan["mode"]=="PUBLISH_ONLY":
            publication(plan["approval"],result["publication"],inside(root,plan["publication_file"],exact=True))
        mail = inbox(query,receipt)
        done = completed(mail,receipt)
        deliveries.append(fingerprint(done))
        if stage=="worker":
            require(result["expectations_sha256"] is None, "작업자 기대값 지문 오류")
        else:
            for suffix in ("expectations","freeze","coverage"):
                name = stage+"-"+suffix+".json"
                if (unit/name).exists():
                    read(name)
            independent(unit,stage,plan,receipt,before,result,mail,done)
        bindings.append(receipt)
    keys = list(plan["checks"])
    gate = decide(observed, {"required":keys,"dependencies":{"다음 인계":keys}})
    status = outcome(gate,plan["mode"],plan["endpoint"])
    validators(plan,root)
    require(all(digest(inside(unit,n,exact=True))==sha for n,sha in sources.items())
            and files(plan,root)==current, "STALE · 취합 중 입력 변경")
    return dict(task_hash=task_hash,outcome=status,bindings=bindings,inputs=current,sources=sources,
                predecessors=predecessors,
                deliveries=deliveries,request_id=plan["request_id"],round=plan["round"],role=plan["role"],
                alias=plan["alias"],path=str(root.resolve()),**gate)


def collect(unit,plan,local,query,*,final=False,proof=None):
    target = unit/("final-review.json" if final else "handoff.json")
    if target.exists():
        raise FileExistsError("이미 회수한 배정")
    result = assess(unit,plan,local,query,final)
    token = fingerprint(result)
    if proof is None:
        print("RESULT OK ·",result["outcome"],"· --write --proof",token)
        return 0
    require(proof==token, "STALE · 사전 검사와 현재 자료 불일치")
    write(target,dict(result,proof=token))
    print("COLLECTED ·",result["outcome"],"· 회차 종료 별도 확인")
    return {"COMPLETE":0,"COMPLETE_WITH_DISCREPANCY":3,"BLOCKED":1}[result["outcome"]]
