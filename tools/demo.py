"""네트워크나 셸 호출 없이 동작하는 모의 검토."""
import argparse
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from control import claim, connection
from handoff import folder, recheck, simulate
from model import ROOT, config, model, read


def handoff(data, endpoint):
    for stage in data["flow"]["sequence"]:
        role = data["profile"]["roles"][stage["role"]]
        targets = ", ".join(t["alias"] + " (" + t["path"] + ")" for t in role["targets"])
        print(stage["label"], role["description"], "·", targets)
    outcomes = []
    for i, filename in enumerate(data["profile"]["samples"], 1):
        run, verdict = simulate(data, f"READ-{i:03}", filename, read("examples/minimal/request.md"), endpoint)
        print(f"\n[모의] {filename} · {run.relative_to(ROOT).as_posix()} · 보고 완료")
        show(verdict)
        outcomes.append(verdict["verification"])
    if outcomes != ["PASS", "FAIL"]:
        raise ValueError("정상·결함 표본의 판정이 기대와 다릅니다")
    print("\n원본 변경 0건 · 모의 실습 완료")


def show(verdict):
    print("검증", verdict["verification"], "·", verdict.get("outcome", "BLOCKED"))
    for key, check in verdict["checks"].items():
        print(key, check["status"], check["reason"])
    for task, reasons in verdict["blocked_by"].items():
        print(task, "보류 · " + ", ".join(reasons) if reasons else "가능")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--case", choices=["handoff", "commands", "concurrency", "connection", "recheck"],
                        default="handoff")
    parser.add_argument("--endpoint", choices=["FINAL", "VERIFIED"], default="FINAL")
    parser.add_argument("--profile", choices=["minimal", "platform"], default="minimal")
    parser.add_argument("--request-id", default="")
    parser.add_argument("--round", default="")
    args = parser.parse_args()
    if args.case == "concurrency":
        sample = config("examples/concurrency/requests.json")
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "work").mkdir()
            for name in ("brief.md", "other.md"):
                (root / "work" / name).touch()
            for job in sample["jobs"]:
                print(job[0], claim(root, sample["aliases"], job))
        return
    if args.case == "recheck":
        run = folder(args.request_id, args.round)
        verdict = recheck(run)
        if verdict.get("recovered"):
            print("미완료 검증 기록 복구 · 기존 보고서 재대조")
        show(verdict)
        if verdict.get("outcome") == "COMPLETE_WITH_DISCREPANCY":
            return 3
        return int(verdict["verification"] != "PASS")
    data = model(args.profile == "platform")
    if args.case == "handoff":
        if "samples" not in data["profile"]:
            parser.error("문서 표본이 없는 프로필입니다")
        handoff(data, args.endpoint)
        return 3 if args.endpoint == "VERIFIED" else 0
    for role in data["profile"]["roles"]:
        if args.case == "commands":
            print(role["description"])
            for title, text in role["quick"]:
                print(title, text)
        elif args.case == "connection":
            print(role["name"], connection(role), "· 자동 배정 보류 · 수동 검토 가능")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError) as exc:
        sys.exit(f"실습 오류 · {exc}")
