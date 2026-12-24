"""기존 배정과 로컬 inbox를 읽기만 한다."""
import json
from handoff import unique_fields
from model import require

IDS = {"run_id":"runId", "task_id":"taskId", "dispatch_id":"dispatchId"}


def identifiers(data, binding, optional=False):
    for key, alias in IDS.items():
        values = [data[k] for k in (key,alias) if k in data]
        require((optional or values) and all(v == binding[key] for v in values), "메시지 ID 불일치 "+key)


def dispatch(query, binding):
    status = query("status")
    require(status["app"]["running"] is True and status["runtime"]["reachable"] is True
            and status["runtime"]["runtimeId"] == binding["runtime"], "배정 후 런타임 변경")
    raw = query("orchestration","worker-show","--dispatch",binding["dispatch_id"],"--full")
    worker = raw.get("worker",raw)
    row = worker.get("dispatch",worker)
    if "dispatchId" not in row and "dispatch_id" not in row:
        row = dict(row,dispatch_id=row["id"])
    identifiers(row,binding)
    require((row.get("terminalHandle") or row.get("terminal")) == binding["handle"]
            and row["worktreeId"] == binding["worktree"] and row["agent"] == binding["agent"],
            "Worker 발신 터미널 또는 실행자 변경")
    if row.get("orcaSessionId") is not None:
        require(row["orcaSessionId"].removeprefix("orca_session_id:").lower()
                == binding["session"].removeprefix("orca_session_id:"), "배정 세션 변경")
    return row


def inbox(query, binding):
    dispatch(query,binding)
    data = query("orchestration","inbox","--terminal","run:"+binding["run_id"],"--limit","50","--full")
    messages = data if isinstance(data,list) else data["messages"]
    require(isinstance(messages,list) and len(messages)<=50, "inbox 조회 범위 오류")
    return messages


def payload(message):
    raw = message.get("payload",{})
    if isinstance(raw,str):
        raw = json.loads(raw, object_pairs_hook=unique_fields)
    require(isinstance(raw,dict), "완료 메시지 payload 오류")
    return raw


def relevant(messages,binding,kind):
    found = []
    for m in messages:
        if m.get("type",m.get("kind")) != kind:
            continue
        sender = m.get("from_handle",m.get("fromHandle"))
        legacy = sender == "dispatch:"+binding["dispatch_id"]
        data = payload(m)
        if not (legacy or sender == binding["handle"] or any(
                obj.get(k) == binding["dispatch_id"] for obj in (m,data) for k in ("dispatch_id","dispatchId"))):
            continue
        require((legacy or (kind=="worker_done" and sender==binding["handle"]))
                and m.get("to_handle",m.get("toHandle")) == "run:"+binding["run_id"], "발신자·수신 Run 오류")
        identifiers(m,binding,legacy)
        identifiers(data,binding,legacy)
        found.append(m)
    return found


def completed(messages,binding):
    items = relevant(messages,binding,"worker_done")
    require(len(items)==1, "worker_done 누락 또는 중복")
    require(payload(items[0]).get("outcome")=="succeeded"
            and items[0].get("outcome","succeeded")=="succeeded", "Worker 성공 미확인")
    return items[0]


def question(messages,binding,sha):
    matches = []
    for m in relevant(messages,binding,"question"):
        data = payload(m)
        body = data.get("question",m.get("question",m.get("body","")))
        if body.startswith("EXPECT "):
            matches.append((body,m))
    require(len(matches)==1 and matches[0][0]=="EXPECT "+sha, "EXPECT 질문 누락·중복·불일치")
    return matches[0][1]
