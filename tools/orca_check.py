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
from results import collect, dependencies, files, validate_plan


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
    reply = json.loads(result.stdout)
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


def snapshot(local, role, alias, query=invoke):
    workers = config("config/workers.json")
    agent = local["executors"].get(role, workers["default"])
    require(agent in workers["allowed_agents"], "미허용 실행자")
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
                agent=agent, version=version, role=role, alias=alias, **state)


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
    return dict(**ids, session=matches[0], handle=handle, runtime=after["runtime"])


def configured(args):
    roles = model(args.profile == "platform")["profile"]["roles"]
    require(any(r["id"] == args.role and any(t["alias"] == args.alias for t in r["targets"])
                for r in roles), "프로필에 없는 담당 또는 대상")
    return config("config/local.json"), next(r for r in roles if r["id"] == args.role)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["check", "capture", "bind", "collect"])
    parser.add_argument("--profile", choices=["minimal", "platform"], default="minimal")
    parser.add_argument("--role", required=True)
    parser.add_argument("--alias", required=True)
    parser.add_argument("--stage", choices=["worker", "verifier"], default="worker")
    for name in ("request-id", "round", "run-id", "task-id", "dispatch-id"):
        parser.add_argument("--" + name, default="")
    args = parser.parse_args()
    local, role = configured(args)
    if args.action == "check":
        state = snapshot(local, args.role, args.alias)
        runs = invoke("orchestration", "run-list")
        workers = invoke("orchestration", "worker-list")
        require(not runs.get("nextCursor") and not workers["page"].get("nextCursor"), "실행 목록 잘림")
        print("로컬 연결 대조 완료 · 세션", len(state["sessions"]), "· 조회 범위 Run", len(runs["runs"]),
              "· Worker", len(workers["workers"]), "· 미회수 여부와 승인 별도 확인")
        return 0
    run = folder(args.request_id, args.round)
    unit = inside(run, "units/" + args.role + "/" + args.alias, exact=True)
    task = inside(unit, "task.json", exact=True)
    task_bytes = task.read_bytes()
    plan = json.loads(task_bytes.decode("utf-8-sig"), object_pairs_hook=unique_fields)
    for key in ("request_id", "round", "role", "alias"):
        require(plan[key] == getattr(args, key), "요청 불일치 " + key)
    validate_plan(plan, role)
    dependencies(run, plan, local)
    if args.action == "collect":
        return collect(unit, plan, local)
    stage = args.stage
    before = inside(unit, stage + "-before.json", exact=True)
    if stage == "verifier":
        previous = load(inside(unit, "worker-bind.json", exact=True))
        require(previous["task_hash"] == digest(task), "STALE · 작업자 계획 변경")
    state = snapshot(local, args.role, args.alias)
    require(task.read_bytes() == task_bytes, "STALE · 조회 중 계획 변경")
    state["task_hash"] = digest(task)
    state["inputs"] = files(plan, Path(state["path"]))
    if args.action == "capture":
        write(before, state)
        print("배정 전 기준 기록 · 실제 배정 및 승인 별도 · task_hash", state["task_hash"])
        return 0
    prior = load(before)
    require(prior["task_hash"] == state["task_hash"], "STALE · 계획 변경")
    ids = {k:getattr(args, k) for k in ("run_id", "task_id", "dispatch_id")}
    require(all(v.strip() and not v.startswith("-") for v in ids.values()), "실제 실행 ID 필요")
    info = invoke("orchestration", "worker-show", "--dispatch", args.dispatch_id, "--full")
    receipt = bind(prior, state, info.get("worker", info), ids)
    if stage == "verifier":
        require(previous["session"] != receipt["session"] and previous["dispatch_id"] != receipt["dispatch_id"],
                "자기 승인 불가")
    write(unit / (stage + "-bind.json"), dict(receipt, task_hash=state["task_hash"]))
    print("기존 배정 세션 대조 완료 · 결과 미판정 · session", receipt["session"])
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as exc:
        sys.exit("연결·인계 보류 · " + (str(exc) if type(exc) is ValueError else type(exc).__name__))
