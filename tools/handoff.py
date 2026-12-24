"""회차별 모의 결과와 증거를 보존한다."""
import hashlib
import json
import re
from pathlib import Path
from uuid import uuid4

from model import ROOT, ID, ROUND, config, inside


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(path, data):
    with path.open("x", encoding="utf-8") as out:
        json.dump(data, out, ensure_ascii=False, indent=2)


def unique_fields(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("중복된 JSON 항목")
    return result


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_fields)


def folder(request_id, number):
    if not re.fullmatch(ID, request_id) or not re.fullmatch(ROUND, number):
        raise ValueError("요청 ID 또는 회차 형식 오류")
    return inside(ROOT, f"requests/{request_id}/runs/{number}", exact=True)


def reserve(request_id):
    parent = folder(request_id, "RUN-001").parent
    parent.mkdir(parents=True, exist_ok=True)
    last = max((int(p.name[4:]) for p in parent.iterdir() if re.fullmatch(ROUND, p.name)), default=0)
    run = folder(request_id, f"RUN-{last + 1:03}")
    run.mkdir()  # 동시 생성은 한쪽만 허용
    return run


def visible_section(text, section):
    """주석과 코드 예시를 제외하고 같은 제목 규칙으로 절의 양쪽 경계를 찾는다."""
    active = comment = False
    fence = None
    for line in text.splitlines():
        if fence:
            if re.fullmatch(r" {0,3}" + fence[0] + "{" + str(len(fence)) + r",}[ \t]*", line):
                fence = None
            continue
        if not comment:
            marker = re.match(r" {0,3}(`{3,}|~{3,})", line)
            if marker:
                fence = marker[1]
                yield ""
                continue
        visible = ""
        while line:
            if comment:
                _, end, line = line.partition("-->")
                comment = not end
            else:
                part, start, line = line.partition("<!--")
                visible += part
                comment = bool(start)
        heading = re.fullmatch(r" {0,3}(#{1,2})(?:[ \t]+(.*))?", visible)
        if heading:
            if active:
                break
            title = re.sub(r"[ \t]+#+[ \t]*$", "", heading[2] or "").strip()
            active = heading[1] == "##" and title == section
        elif active:
            yield visible


def inspect(text, gates):
    section = gates["section"]
    body = "\n".join(visible_section(text, section)).strip("\n")
    paragraphs = re.split(r"\n\s*\n", body) if body.strip() else []
    checks = {}
    for key in gates["required"]:
        hit = next(((n, p) for n, p in enumerate(paragraphs, 1)
                    if re.search("^" + re.escape(key) + r"[ \t]*[:：][ \t]*\S", p, re.M)), None)
        if hit:
            reason = f"{section} {hit[0]}문단 · {hit[1]}"
        elif paragraphs:
            reason = f"{key} 누락 · {section} {len(paragraphs)}문단까지 확인 · {paragraphs[-1]}"
        else:
            reason = f"{section} 절 또는 본문 없음"
        checks[key] = {"status": "PASS" if hit else "FAIL", "reason": reason}
    return checks


def validate(report):
    schema = config("config/result.schema.json")
    types = {"string": str, "boolean": bool, "array": list, "object": dict, "null": type(None)}
    fields = schema["required"] + schema["then" if report.get("mock") else "else"]["required"]
    for key in fields:
        kind = schema["properties"][key]["type"]
        allowed = kind if isinstance(kind,list) else [kind]
        if key not in report or type(report[key]) not in tuple(types[k] for k in allowed):
            raise ValueError("결과 형식 오류 " + key)
    statuses = schema["properties"]["checks"]["additionalProperties"]["properties"]["status"]["enum"]
    if not report["checks"]:
        raise ValueError("검사 없음")
    for check in report["checks"].values():
        if (not isinstance(check, dict) or check.get("status") not in statuses
                or not isinstance(check.get("reason"), str) or not check["reason"].strip()):
            raise ValueError("검사 상태 또는 사유 오류")


def publication(approval, receipt, file):
    if not isinstance(approval, dict) or not all(isinstance(approval.get(k), str) and approval[k].strip()
                                                 for k in ("target", "id", "reason", "hash", "path")):
        raise ValueError("게시 승인 없음")
    if not isinstance(receipt, dict):
        raise ValueError("게시 결과 없음")
    for key in ("target", "id", "path", "hash"):
        if approval[key] != receipt.get(key):
            raise ValueError("게시 불일치 " + key)
    path = Path(approval["path"])
    if not path.is_absolute() or path != path.resolve() or path != file.resolve():
        raise ValueError("게시 실제 경로 불일치")
    if not file.is_file() or digest(file) != approval["hash"]:
        raise ValueError("게시 파일 변경")


def decide(checks, gates):
    for key in gates["required"]:
        checks.setdefault(key, {"status": "NOT_RUN", "reason": "필수 검사 미보고"})
    states = [checks[k]["status"] for k in gates["required"]]
    status = next(s for s in ("STALE", "FAIL", "NOT_RUN", "PASS") if s in states)
    tasks = {task: [k for k in needs if checks[k]["status"] != "PASS"]
             for task, needs in gates["dependencies"].items()}
    return {"verification": status, "checks": checks, "blocked_by": tasks}


def outcome(verdict, mode, endpoint):
    statuses = {c["status"] for c in verdict["checks"].values()}
    if verdict["verification"] == "PASS" and statuses == {"PASS"}:
        return "COMPLETE"
    if (mode == "VERIFY_ONLY" and endpoint == "VERIFIED" and "FAIL" in statuses
            and statuses <= {"FAIL", "PASS"} and verdict["verification"] == "FAIL"):
        return "COMPLETE_WITH_DISCREPANCY"
    return "BLOCKED"


def recheck(run):
    report = load(inside(run, "report.json", exact=True))
    verdict = review(run, report)
    target = inside(run, "verification.json", exact=True)
    if not target.exists():
        if not report["mock"]:
            raise ValueError("실제 연동은 기존 배정과 승인 근거를 별도로 대조하세요")
        write(target, verdict)
        verdict = {**verdict, "recovered": True}
    write(run / f"recheck-{uuid4().hex}.json", verdict)
    return verdict


def review(run, report, *, real=False, publish=None):
    spec = load(inside(run, "request.json", exact=True))
    if run != folder(spec["request_id"], spec["round"]):
        raise ValueError("회차 경로 불일치")
    validate(report)
    for key in ("request_id", "round", "role", "run_id", "task_id", "dispatch_id", "mock"):
        if report[key] != spec[key]:
            raise ValueError("응답 불일치 " + key)
    if real or not report["mock"]:
        raise ValueError("실제 연동 필요 · orca_check.py collect로 배정 증거를 확인하세요")
    if not report["report_complete"] or report["changes"]:
        raise ValueError("미완료 또는 검토 전용 변경")
    evidence = inside(run, "evidence.json", exact=True)
    if not evidence.is_file() or digest(evidence) != report["evidence_hash"]:
        raise ValueError("증거 누락 또는 변경")
    log = load(evidence)
    if log.get("dispatch_id") != spec["dispatch_id"] or log.get("checks") != report["checks"]:
        raise ValueError("증거 내용 불일치")
    if (not isinstance(spec.get("draft"), str) or not spec["draft"].strip()
            or log.get("request_hash") != digest(run / "request.json")):
        # 변경된 요청의 필수 검사와 의존 관계는 신뢰하지 않는다.
        gates = config("config/gates.json")
        return decide({k: {"status": "STALE", "reason": "요청 지문 누락 또는 변경"}
                       for k in gates["required"]}, gates)
    gates = spec["gates"]
    source = inside(ROOT, spec["source"], exact=True)
    if publish is not None:
        publication(spec.get("approval"), publish, source)
    if (report["input_hash"] != spec["input_hash"] or not source.is_file()
            or digest(source) != spec["input_hash"]):
        return decide({k: {"status": "STALE", "reason": "요청 또는 검토 원본 변경"}
                       for k in gates["required"]}, gates)
    expected = inspect(source.read_text(encoding="utf-8"), gates)
    if set(report["checks"]) - set(expected):
        raise ValueError("범위 밖 검사")
    for key, check in report["checks"].items():
        if check["status"] in ("PASS", "FAIL") and check != expected.get(key):
            raise ValueError("원본 대조 실패")
    verdict = decide(report["checks"].copy(), gates)
    verdict["outcome"] = outcome(verdict, spec.get("mode"), spec.get("endpoint", "FINAL"))
    verdict["verified_by"] = spec["sequence"]["verify"]
    return verdict


def accept(run, report, **conditions):
    if (run / "report.json").exists():
        raise ValueError("중복 응답")
    verdict = review(run, report, **conditions)
    write(run / "report.json", report)
    write(run / "verification.json", verdict)
    return verdict


def simulate(data, request_id, filename, original, endpoint="FINAL"):
    if endpoint not in ("VERIFIED", "FINAL"):
        raise ValueError("종료점 오류")
    roles = data["profile"]["roles"]
    sequence = data["sequence"]
    reader = next(r for r in roles if r["id"] == sequence["review"])
    base = inside(ROOT, reader["targets"][0]["path"], exact=True)
    source = inside(base, filename, exact=True)
    text = source.read_bytes()
    run = reserve(request_id)
    token = f"MOCK-{request_id}-{run.name}"
    identity = dict(request_id=request_id, round=run.name, role=reader["id"], mock=True,
                    run_id=token, task_id=token+"-T", dispatch_id=token+"-D",
                    input_hash=hashlib.sha256(text).hexdigest())
    flow = data["flow"]
    draft = data["template"].format(
        id=request_id, previous="독립 표본", text=original,
        mode="VERIFY_ONLY · " + flow["modes"]["VERIFY_ONLY"], scope=flow["scopes"][0],
        assignment="MANUAL · " + flow["assignment"]["MANUAL"],
        targets=reader["description"] + " / " + reader["targets"][0]["alias"] + " (" +
                source.relative_to(ROOT).as_posix() + ")",
        exclude="원본 변경과 명령 실행", stop=endpoint + " · 결과와 증거 제출", publish="게시 금지")
    write(run / "request.json", dict(**identity, mode="VERIFY_ONLY", endpoint=endpoint, original=original, draft=draft,
          source=source.relative_to(ROOT).as_posix(), allowed_changes=[], gates=data["gates"],
          sequence=sequence, roles=roles, command=data["command"]))
    checks = inspect(text.decode("utf-8").replace("\r\n", "\n"), data["gates"])
    write(run / "evidence.json", {"dispatch_id": identity["dispatch_id"], "checks": checks,
                                  "request_hash": digest(run / "request.json")})
    report = dict(**identity, report_complete=True, changes=[], checks=checks,
                  evidence_hash=digest(run / "evidence.json"))
    return run, accept(run, report)
