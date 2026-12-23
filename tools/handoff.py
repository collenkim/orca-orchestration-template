"""회차별 모의 결과와 증거를 보존한다."""
import hashlib
import json
import re
from uuid import uuid4

from model import ROOT, ID, ROUND, config, inside


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(path, data):
    with path.open("x", encoding="utf-8") as out:
        json.dump(data, out, ensure_ascii=False, indent=2)


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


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
    types = {"string": str, "boolean": bool, "array": list, "object": dict}
    for key in schema["required"]:
        if type(report.get(key)) is not types[schema["properties"][key]["type"]]:
            raise ValueError("결과 형식 오류 " + key)
    statuses = schema["properties"]["checks"]["additionalProperties"]["properties"]["status"]["enum"]
    if not report["checks"]:
        raise ValueError("검사 없음")
    for check in report["checks"].values():
        if (not isinstance(check, dict) or check.get("status") not in statuses
                or not isinstance(check.get("reason"), str) or not check["reason"].strip()):
            raise ValueError("검사 상태 또는 사유 오류")


def publication(approval, receipt, file):
    if not approval or not all(str(approval.get(k) or "").strip()
                               for k in ("target", "id", "reason", "hash")):
        raise ValueError("게시 승인 없음")
    for key in ("target", "id"):
        if approval[key] != receipt.get(key):
            raise ValueError("게시 불일치 " + key)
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
    if real and report["mock"]:
        raise ValueError("실제 연동 필요")
    if publish is not None:
        publication(spec.get("approval"), publish, inside(ROOT, spec["source"], exact=True))
    if not report["report_complete"] or report["changes"]:
        raise ValueError("미완료 또는 검토 전용 변경")
    evidence = inside(run, "evidence.json", exact=True)
    if not evidence.is_file() or digest(evidence) != report["evidence_hash"]:
        raise ValueError("증거 누락 또는 변경")
    log = load(evidence)
    if log.get("dispatch_id") != spec["dispatch_id"] or log.get("checks") != report["checks"]:
        raise ValueError("증거 내용 불일치")
    gates = spec["gates"]
    source = inside(ROOT, spec["source"], exact=True)
    if (("draft" in spec and log.get("request_hash") != digest(run / "request.json"))
            or report["input_hash"] != spec["input_hash"] or not source.is_file()
            or digest(source) != spec["input_hash"]):
        return decide({k: {"status": "STALE", "reason": "요청 또는 검토 원본 변경"}
                       for k in gates["required"]}, gates)
    expected = inspect(source.read_text(encoding="utf-8"), gates)
    for key, check in report["checks"].items():
        if check["status"] == "PASS" and check != expected.get(key):
            raise ValueError("원본 대조 실패")
    verdict = decide(report["checks"].copy(), gates)
    verdict["verified_by"] = spec["sequence"]["verify"]
    return verdict


def accept(run, report, **conditions):
    if (run / "report.json").exists():
        raise ValueError("중복 응답")
    verdict = review(run, report, **conditions)
    write(run / "report.json", report)
    write(run / "verification.json", verdict)
    return verdict


def simulate(data, request_id, filename, original):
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
        exclude="원본 변경과 명령 실행", stop="결과와 증거 제출", publish="게시 금지")
    write(run / "request.json", dict(**identity, mode="VERIFY_ONLY", original=original, draft=draft,
          source=source.relative_to(ROOT).as_posix(), allowed_changes=[], gates=data["gates"],
          sequence=sequence, roles=roles, command=data["command"]))
    checks = inspect(text.decode("utf-8").replace("\r\n", "\n"), data["gates"])
    write(run / "evidence.json", {"dispatch_id": identity["dispatch_id"], "checks": checks,
                                  "request_hash": digest(run / "request.json")})
    report = dict(**identity, report_complete=True, changes=[], checks=checks,
                  evidence_hash=digest(run / "evidence.json"))
    return run, accept(run, report)
