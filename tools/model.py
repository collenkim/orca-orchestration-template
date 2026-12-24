"""공개 입력과 경로 계약. 브라우저와 모의 도구가 함께 사용한다."""
import json
import re
from pathlib import Path, PureWindowsPath

ROOT = Path(__file__).resolve().parents[1]
ID = r"[A-Z][A-Z0-9]{0,15}(?:-[A-Z0-9]{1,16}){1,3}"
ROUND = r"RUN-(?!000)[0-9]{3}"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def relative(value):
    path = PureWindowsPath(value)
    if (not value or path.anchor or ".." in path.parts or ":" in value
            or "\\" in value or any(s.endswith((" ", ".")) for s in path.parts)):
        raise ValueError("허용 상대 경로 이탈")
    return value


def inside(base, name, *, exact=False):
    base = base.resolve()
    raw = base / relative(name)
    actual = raw.resolve()
    if not actual.is_relative_to(base) or (exact and actual != raw):
        raise ValueError("실제 경로 이탈")
    return actual


def read(name):
    return inside(ROOT, name, exact=True).read_text(encoding="utf-8").strip()


def config(name):
    return json.loads(read(name))


def model(platform=False):
    profile = config("examples/platform/profile.json" if platform else "config/profiles/minimal.json")
    flow = config("config/workflow.json")
    roles = profile["roles"]
    aliases, ids, modes = {}, set(), set()
    quick = re.findall(r"^# (.+)\n([^#]+)", read("commands/quick.md"), re.M)
    if not quick:
        raise ValueError("빠른 명령 없음")
    for role in roles:
        key = role["id"]
        if not re.fullmatch(r"[\w-]+", key) or key in ids or not role["targets"]:
            raise ValueError("역할 또는 대상 오류")
        role["check_prefixes"] = profile["check_prefixes"]
        ids.add(key)
        modes.update(role["modes"])
        targets, role_aliases = [], set()
        for target in role["targets"]:
            alias, path = target["alias"], relative(target["path"])
            if (not re.fullmatch(r"[\w-]+", alias) or aliases.setdefault(alias, path) != path
                    or alias in role_aliases):
                raise ValueError("저장소 별칭 중복")
            role_aliases.add(alias)
            targets.append(f"{alias} ({path})")
        role["description"] = f'{role["name"]} [{key}] · {role["scope"]} · {role["executor"]}'
        role["quick"] = [[title, body.strip().format(role=role["name"], scope=role["scope"],
                                                     targets=", ".join(targets))]
                         for title, body in quick]
    if not modes.issubset(flow["modes"]) or "VERIFY_ONLY" not in modes:
        raise ValueError("지원 모드 오류")
    flow["modes"] = {k: v for k, v in flow["modes"].items() if k in modes}
    sequence = {}
    for stage in flow["sequence"]:
        role = roles[stage["role"]]
        if "VERIFY_ONLY" not in role["modes"]:
            raise ValueError("검토 역할의 모드 오류")
        sequence[stage["action"]] = role["id"]
    return dict(profile=profile, flow=flow, sequence=sequence, gates=config("config/gates.json"),
                template=read("templates/request.md"), idPattern=ID, roundPattern=ROUND,
                command=read("commands/demo.md"))
