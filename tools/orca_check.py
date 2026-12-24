"""로컬 Orca 조회 전용. 배정과 메시지 수신 상태를 변경하지 않는다."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from uuid import UUID

from handoff import digest, folder, load, write, unique_fields
from model import config, inside, model, require
from results import EARLY, collect, dependencies, files, validate_plan, validators
from expectations import freeze, fingerprint
from receipts import inbox, completed
from rounds import manifest, single_writer, verified, describe, close, final_approval


def invoke(*args):
    default = "orca-ide" if sys.platform.startswith("linux") else "orca"
    exe = os.environ.get("ORCA_CLI_COMMAND") or default
    cmd = [exe, *args]
    if args != ("--version",):
        cmd += ["--environment", "local", "--json"]
    result = subprocess.run(cmd, capture_output=True, encoding="utf-8", timeout=20)
    require(result.returncode == 0, f"{args[0]} 조회 실패 · 코드 {result.returncode}")
    if args == ("--version",):
        return result.stdout.strip()
    reply = json.loads(result.stdout, object_pairs_hook=unique_fields)
    require(reply.get("ok") is True, args[0] + " 조회 실패")
    return reply["result"]


def rows(result, key):
    items = result[key]
    require(result.get("truncated") is False and isinstance(items, list)
            and result.get("totalCount", len(items)) == len(items), key + " 목록 불완전")
    return items


def session_id(value):
    raw = value.removeprefix("orca_session_id:")
    parsed = UUID(raw)
    require(parsed.int and str(parsed) == raw.lower(), "세션 UUID 오류")
    return "orca_session_id:" + str(parsed)


def baseline(worktree, agents, terminals):
    panes, handles, leaves, sessions = {}, set(), set(), {}
    for t in rows(terminals, "terminals"):
        handle, tab, leaf = t["handle"], t["tabId"], t["leafId"]
        pane = f"{tab}:{leaf}"
        require(t["worktreeId"] == worktree and handle and tab and leaf
                and handle not in handles and leaf not in leaves and pane not in panes,
                "터미널 누락 또는 중복")
        panes[pane] = handle
        handles.add(handle)
        leaves.add(leaf)
    seen = set()
    for a in rows(agents, "agents"):
        pane = a["paneKey"]
        require(a["worktreeId"] == worktree and pane in panes and pane not in seen,
                "세션과 터미널 연결 불명확")
        seen.add(pane)
        if a["orcaSessionId"] is None:
            continue
        key = session_id(a["orcaSessionId"])
        require(key not in sessions, "세션 중복")
        sessions[key] = dict(handle=panes[pane], leaf=pane.rsplit(":", 1)[-1], agent=a["agent"])
    return dict(handles=sorted(handles), leaves=sorted(leaves), sessions=sessions)


def runtime(query):
    status = query("status")
    info = status["runtime"]
    require(status["app"]["running"] is True and info["reachable"] is True and info["runtimeId"],
            "로컬 런타임 미확인")
    return info["runtimeId"]


def guidance_for(agent):
    workers = config("config/workers.json")
    require(agent in workers["allowed_agents"], "미허용 실행자")
    common = workers["common"]
    extra = workers["agent_guidance"].get(agent,[])
    require({"AGENTS.md","rules/common.md"} <= set(common)
            and len(common+extra)==len(set(common+extra))
            and ("CLAUDE.md" in common+extra)==(agent=="claude"), "실행자 지침 분리 오류")
    return common+extra


def snapshot(local, role, alias, query=invoke):
    workers = config("config/workers.json")
    agent = local["executors"].get(role, workers["default"])
    guidance = guidance_for(agent)
    version = query("--version")
    require(version and local["version"] == version, "버전 불일치")
    rid = runtime(query)
    selector = local["selectors"][alias]
    wid = selector.removeprefix("id:")
    path = Path(local["workspaces"][alias])
    require(wid and wid not in ("current", "active") and path.is_absolute() and path.is_dir(),
            "selector 또는 작업 경로 오류")
    listing = rows(query("worktree", "list"), "worktrees")
    matches = [w for w in listing if w["id"] == wid]
    require(len(matches) == 1, "작업 공간 누락 또는 중복")
    row = matches[0]
    require(row["hostId"] == "local" and row["isArchived"] is False and row["instanceId"]
            and path.samefile(row["path"]), "로컬 대상 폴더 불일치")
    scope = ("--worktree", "id:" + wid)
    show = query("worktree", "show", *scope)
    shown = show.get("worktree", show)
    require(all(shown[k] == row[k] for k in ("id", "path", "instanceId")), "목록과 상세 불일치")
    installed = query("agent", "installed", *scope)["agents"]
    require(sum(a["id"] == agent for a in installed) == 1, "실행자 설치 미확인")
    agents = query("agent", "list", *scope)
    terminals = query("terminal", "list", *scope)
    state = baseline(wid, agents, terminals)
    require(runtime(query) == rid, "조회 중 런타임 변경")
    return dict(runtime=rid, worktree=wid, instance=row["instanceId"], path=str(path.resolve()),
                agent=agent, version=version, role=role, alias=alias, guidance=guidance, **state)


def bind(before, after, worker, ids):
    for k in ("runtime", "worktree", "instance", "path", "agent", "version", "role", "alias"):
        require(before[k] == after[k], "배정 전후 불일치 " + k)
    dispatch = worker.get("dispatch", worker)
    for k, field in (("run_id", "runId"), ("task_id", "taskId"), ("dispatch_id", "dispatchId")):
        value = dispatch.get(field, dispatch.get(k))
        if k == "dispatch_id" and value is None:
            value = dispatch.get("id")
        require(ids[k] and value == ids[k], "배정 불일치 " + k)
    handle = dispatch.get("terminalHandle") or dispatch.get("terminal")
    require(isinstance(handle, str) and handle and handle not in before["handles"]
            and dispatch["agent"] == after["agent"] and dispatch["worktreeId"] == after["worktree"],
            "이전 터미널 또는 배정 대상 불일치")
    matches = [sid for sid, entry in after["sessions"].items()
               if sid not in before["sessions"] and entry["handle"] == handle
               and entry["leaf"] not in before["leaves"] and entry["agent"] == after["agent"]]
    require(len(matches) == 1, "새 독립 세션 미확인")
    if dispatch.get("orcaSessionId") is not None:
        require(session_id(dispatch["orcaSessionId"]) == matches[0], "배정 세션 불일치")
    return dict(**ids, session=matches[0], handle=handle, runtime=after["runtime"],
                worktree=after["worktree"],agent=after["agent"])


def handle(run,state,args,local,roles):
    if args.action=="close":
        return close(run,state,args,local,invoke)
    if args.action=="approve-final":
        verified(run,state,local)
        final_approval(run,state,args.approval)
        print("최종 검토 승인 기록 완료")
        return 0
    name="units/"+args.role+"/"+args.alias
    require(name in state["units"], "담당 계획 미등록")
    unit=inside(run,name,exact=True)
    task=inside(unit,"task.json",exact=True)
    plan=load(task)
    entry=state["units"][name]
    require(digest(task)==entry["task_hash"], "STALE · 승인 계획 변경")
    validate_plan(plan,roles[args.role])
    require(plan["endpoint"] not in EARLY, "요청 종료점에서 담당 배정 금지")
    stage=args.stage
    final=stage=="final"
    root=Path(local["workspaces"][args.alias])
    require(str(root.resolve())==entry["path"], "작업 경로 변경")
    predecessors=dependencies(run,plan,local)
    validators(plan,root)
    require(not (unit/"defect.json").exists(), "미해결 검사기 결함")
    if final:
        verified(run,state,local)
        approval_sha=final_approval(run,state)
        if args.action!="capture":
            baseline_record=load(inside(unit,"final-before.json",exact=True))
            require(baseline_record["approval_sha256"]==approval_sha, "STALE · 최종 검토 승인 변경")
    target=unit/("final-review.json" if final else "handoff.json")
    if target.exists():
        raise FileExistsError("이미 회수한 배정")
    if args.action=="collect":
        return collect(unit,plan,local,invoke,final=final,proof=args.proof if args.write else None)
    before=inside(unit,stage+"-before.json",exact=True)
    bound=inside(unit,stage+"-bind.json",exact=True)
    if args.action=="freeze":
        binding=load(bound)
        prior=load(before)
        require(binding["baseline_hash"]==digest(before) and binding["task_hash"]==entry["task_hash"]
                and prior["predecessors"]==predecessors and prior["inputs"]==files(plan,root), "STALE · 기대값 입력 변경")
        freeze(unit,stage,plan,binding,prior["inputs"],inbox(invoke,binding))
        return 0
    if bound.exists():
        raise FileExistsError("기존 배정 확인 필요")
    earlier=[]
    for other in ("worker","verifier","final"):
        if other==stage:
            break
        previous=load(inside(unit,other+"-bind.json",exact=True))
        require(previous["task_hash"]==entry["task_hash"], "STALE · 작업자 계획 변경")
        earlier.append(previous)
    if args.action=="capture" and before.exists():
        raise FileExistsError("기존 배정 준비 기록 확인 필요")
    if args.action=="capture" and earlier and not final:
        completed(inbox(invoke,earlier[-1]),earlier[-1])
    live=snapshot(local,args.role,args.alias)
    live["inputs"]=files(plan,root)
    live["predecessors"]=predecessors
    if final:
        live["approval_sha256"]=approval_sha
    require(digest(task)==entry["task_hash"],"STALE · 조회 중 계획 변경")
    live["task_hash"]=entry["task_hash"]
    if args.action=="capture":
        if stage=="worker":
            require(live["inputs"]==entry["inputs"],"STALE · 발행 전 원본 변경")
        caller=invoke("status").get("caller",{}).get("orcaSessionId")
        if not caller:
            caller=local.get("coordinator_session","")
            require(caller and session_id(caller) in live["sessions"],"Coordinator 세션 미확인")
        live["coordinator"]=session_id(caller)
        require(all(live["coordinator"]!=b["session"] for b in earlier),"Coordinator와 담당 세션 중복")
        write(before,live)
        print("배정 전 기록 · task_hash",live["task_hash"],"· input_sha256",fingerprint(live["inputs"]))
        print("전달 지침",*guidance_for(live["agent"]))
        return 0
    prior=load(before)
    require(prior["predecessors"]==predecessors and prior["task_hash"]==live["task_hash"], "STALE · 계획 변경")
    ids={k:getattr(args,k) for k in ("run_id","task_id","dispatch_id")}
    require(all(v.strip() and not v.startswith("-") for v in ids.values()),"실제 실행 ID 필요")
    info=invoke("orchestration","worker-show","--dispatch",args.dispatch_id,"--full")
    receipt=bind(prior,live,info.get("worker",info),ids)
    require(receipt["session"]!=prior["coordinator"] and all(
        all(b[k]!=receipt[k] for k in ("session","task_id","dispatch_id")) for b in earlier),"자기 승인 불가")
    write(bound,dict(receipt,task_hash=live["task_hash"],baseline_hash=digest(before)))
    print("기존 배정 세션 대조 완료 · 결과 미판정 · session_id",receipt["session"])
    return 0


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=["check","open","status","capture","bind","freeze","collect","approve-final","close"])
    parser.add_argument("--profile",choices=["minimal","platform"],default="minimal")
    parser.add_argument("--stage",choices=["worker","verifier","final"],default="worker")
    parser.add_argument("--write",action="store_true")
    parser.add_argument("--close",choices=["complete","blocked"],default="complete")
    for name in ("role","alias","request-id","round","run-id","task-id","dispatch-id","parent",
                 "proof","approval","worker-state","reason"):
        parser.add_argument("--"+name,default="")
    args=parser.parse_args()
    require(not (args.write or args.proof) or (args.action=="collect" and args.write and args.proof),
            "저장에는 collect --write --proof 필요")
    roles={r["id"]:r for r in model(args.profile=="platform")["profile"]["roles"]}
    if args.action=="status":
        run=folder(args.request_id,args.round)
        state=load(inside(run,"state.json",exact=True))
        finished=inside(run,"completion.json",exact=True)
        progress=load(finished)["status"] if finished.is_file() else "열림"
        print(state["mode"],state["endpoint"],progress,describe(run,state))
        return 0
    local=config("config/local.json")
    if args.action not in ("open","close","approve-final"):
        require(args.role in roles and args.alias in {t["alias"] for t in roles[args.role]["targets"]},
                "프로필에 없는 담당 또는 대상")
    if args.action=="check":
        state=snapshot(local,args.role,args.alias)
        runs=invoke("orchestration","run-list")
        workers=invoke("orchestration","worker-list")
        require(not runs.get("nextCursor") and not workers["page"].get("nextCursor"), "실행 목록 잘림")
        print("로컬 연결 대조 완료 · 세션",len(state["sessions"]),"· 조회 범위 Run",len(runs["runs"]),
              "· Worker",len(workers["workers"]),"· 미회수 여부와 승인 별도 확인")
        return 0
    run=folder(args.request_id,args.round)
    path=inside(run,"state.json",exact=True)
    def execute():
        require(not (run/"completion.json").exists(),"종료 회차 보존 필요")
        if args.action=="open":
            state=manifest(run,roles,local,args.parent)
            write(path,dict(state,profile=args.profile))
            print("계획 고정",fingerprint(state))
            return 0
        state=load(path)
        require(state["profile"]==args.profile and state["round"]==args.round
                and state["request_id"]==args.request_id,"회차 또는 프로필 불일치")
        return handle(run,state,args,local,roles)
    if args.action=="collect" and not args.write:
        return execute()
    with single_writer(run):
        return execute()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as exc:
        if isinstance(exc,FileNotFoundError) and exc.filename:
            message = "필수 파일 또는 실행 파일 없음 · " + Path(exc.filename).name
        elif isinstance(exc,FileExistsError) and exc.filename:
            message = "기존 기록 또는 잠금 확인 필요 · " + Path(exc.filename).name
        elif type(exc) in (ValueError,FileExistsError):
            message = str(exc)
        else:
            message = type(exc).__name__
        sys.exit("연결·인계 보류 · " + message)
