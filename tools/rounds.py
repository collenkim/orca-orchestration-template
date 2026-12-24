"""요청별 변경 직렬화, 회차별 불변 계획과 종료 기록."""
from contextlib import contextmanager
from pathlib import Path
import re

from handoff import digest, load, write
from model import inside, require, ROUND
from receipts import dispatch
from results import EARLY, current_gate, dependencies, files, validate_plan, validators


@contextmanager
def single_writer(run):
    lock = inside(run.parent.parent,".writing",exact=True)
    lock.mkdir()
    try:
        yield
    finally:
        lock.rmdir()


def manifest(run,roles,local,parent):
    previous = sorted(p for p in run.parent.iterdir() if p!=run and re.fullmatch(ROUND,p.name)
                      and (p/"state.json").exists())
    for older in previous:
        require(older.name<run.name and inside(older,"completion.json",exact=True).is_file()
                and load(older/"completion.json")["round"]==older.name, "열린 회차 또는 회차 순서 오류")
    require(parent==(previous[-1].name if previous else ""), "상위 회차 불일치")
    tasks, ids, mode, end = {},set(),None,None
    for path in sorted(inside(run,"units",exact=True).glob("*/*/task.json")):
        name = path.parent.relative_to(run).as_posix()
        plan = load(inside(run,name+"/task.json",exact=True))
        role,alias = name.split("/")[1:]
        require((plan["request_id"],plan["round"],plan["role"],plan["alias"])==
                (run.parent.parent.name,run.name,role,alias), "요청 불일치")
        require(role in roles and alias in {t["alias"] for t in roles[role]["targets"]}, "허용 대상 오류")
        validate_plan(plan,roles[role])
        require(not ids.intersection(plan["checks"]), "담당 간 검사 ID 중복")
        ids.update(plan["checks"])
        require(not tasks or (mode,end)==(plan["mode"],plan["endpoint"]), "모드·종료점 혼합")
        mode,end = plan["mode"],plan["endpoint"]
        root = Path(local["workspaces"][alias])
        require(root.is_absolute() and root.is_dir(), "허용 폴더 확인 필요")
        if end not in ("PLAN","REVIEWED"):
            validators(plan,root)
        require(not list(path.parent.glob("*-bind.json")) and not (path.parent/"handoff.json").exists(),
                "기존 배정 보존 필요")
        tasks[name]=dict(task_hash=digest(path),inputs=files(plan,root),path=str(root.resolve()),
                         after=["units/"+r["role"]+"/"+r["alias"] for r in plan["requires"]])
    require(tasks,"회차 계획 없음")
    ready=set()
    while len(ready)<len(tasks):
        more={name for name,task in tasks.items() if set(task["after"])<=ready}-ready
        require(more,"선행 계획 누락 또는 순환")
        ready.update(more)
    return dict(request_id=run.parent.parent.name,round=run.name,parent=parent,mode=mode,endpoint=end,units=tasks)


def describe(run,state):
    statuses = {}
    for name in state["units"]:
        unit=inside(run,name,exact=True)
        for stage in ("worker","verifier","final"):
            if not (unit/(stage+"-before.json")).exists():
                continue
            path=inside(unit,stage+"-bind.json",exact=True)
            target="final-review.json" if stage=="final" else "handoff.json"
            key=name+"/"+stage
            if not path.exists():
                statuses[key]="배정 상태 미확인"
                continue
            receipt=load(path)
            status="미회수"
            if (unit/target).exists():
                record=load(inside(unit,target,exact=True))
                require(receipt in record["bindings"],"회수 상태 불일치")
                status="회수 · "+record["outcome"]
            statuses[key]=status+" · "+" / ".join(receipt[k] for k in ("run_id","task_id","dispatch_id"))
    return statuses


def verified(run,state,local,final=False):
    outcomes=[]
    for name,task in state["units"].items():
        unit=inside(run,name,exact=True)
        root=Path(local["workspaces"][name.split("/")[2]])
        require(digest(inside(unit,"task.json",exact=True))==task["task_hash"], "STALE · 회차 계획 변경")
        gate=current_gate(unit,root)
        require(gate["predecessors"]==dependencies(run,load(unit/"task.json"),local), "STALE · 선행 결과 변경")
        require(gate["outcome"]=="COMPLETE" or
                (state["endpoint"]=="VERIFIED" and gate["outcome"]=="COMPLETE_WITH_DISCREPANCY"),
                "필수 검사 미통과")
        outcomes.append(gate["outcome"])
        if final:
            require(current_gate(unit,root,"final-review.json")["outcome"]=="COMPLETE", "최종 검토 미통과")
            require(load(inside(unit,"final-before.json",exact=True))["approval_sha256"]==digest(run/"final-approval.json"),
                    "STALE · 최종 검토 승인 변경")
    return "COMPLETE_WITH_DISCREPANCY" if "COMPLETE_WITH_DISCREPANCY" in outcomes else "COMPLETE"


def final_approval(run,state,approval=None):
    require(state["endpoint"]=="FINAL", "최종 검토 범위 아님")
    path = inside(run,"final-approval.json",exact=True)
    evidence = dict(state_hash=digest(run/"state.json"), handoffs={
        name:digest(inside(run,name+"/handoff.json",exact=True)) for name in state["units"]
    })
    if approval is not None:
        require(approval.strip(), "최종 검토 승인 근거 필요")
        write(path,dict(evidence,approval=approval))
    require(path.is_file(), "최종 검토 승인 없음")
    saved = load(path)
    require(saved["approval"].strip() and all(saved[k]==v for k,v in evidence.items()),
            "STALE · 최종 검토 승인 대상 변경")
    return digest(path)


def close(run,state,args,local,query):
    if args.close=="blocked":
        require(args.approval.strip() and args.reason.strip(), "중단 승인과 사유 필요")
        for name in state["units"]:
            unit=inside(run,name,exact=True)
            for stage in ("worker","verifier","final"):
                if not (unit/(stage+"-before.json")).exists():
                    continue
                target="final-review.json" if stage=="final" else "handoff.json"
                if (unit/target).exists():
                    continue
                receipt=load(inside(unit,stage+"-bind.json",exact=True))
                row=dispatch(query,receipt)
                require(args.worker_state=="terminated" and
                        (row.get("state")=="terminated" or row.get("status")=="terminated"),
                        "미회수 Worker 종료 미확인")
        status="BLOCKED"
    elif state["endpoint"] in EARLY:
        for name,task in state["units"].items():
            unit=inside(run,name,exact=True)
            plan=load(inside(unit,"task.json",exact=True))
            require(digest(unit/"task.json")==task["task_hash"] and files(plan,Path(task["path"]))==task["inputs"],
                    "STALE · 승인 입력 변경")
            if state["endpoint"]=="ISSUED":
                validators(plan,Path(task["path"]))
        status=state["endpoint"]
    else:
        status=verified(run,state,local,state["endpoint"]=="FINAL")
        if state["endpoint"]=="FINAL":
            final_approval(run,state)
    write(run/"completion.json",dict(request_id=state["request_id"],round=run.name,status=status,endpoint=state["endpoint"],
          reason=args.reason,approval=args.approval,worker_state=args.worker_state,records=describe(run,state)))
    print("회차 종료 ·",status)
    return 3 if status=="COMPLETE_WITH_DISCREPANCY" else 0
