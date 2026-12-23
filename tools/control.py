"""실행자를 호출하지 않는 연결 점검과 임시 작업 영역 선점."""
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from model import config, inside


def connection(role, inventory=None):
    try:
        local = config("config/local.json")
        if not inventory or not local["version"].strip() or local["version"] != inventory["version"]:
            return "연결 또는 버전 확인 필요"
        executor = local["executors"][role["id"]].strip()
        if not executor or executor not in inventory["executors"]:
            return "실행자 확인 필요"
        for target in role["targets"]:
            alias = target["alias"]
            selector = local["selectors"][alias].strip()
            if not selector:
                return "selector 미지정"
            matches = [w for w in inventory["workspaces"] if w["id"] == selector]
            if len(matches) != 1:
                return "selector 모호 또는 불일치"
            path = Path(local["workspaces"][alias])
            if not path.is_absolute() or not path.is_dir() or not path.samefile(matches[0]["path"]):
                return "폴더 불일치"
    except (OSError, KeyError, ValueError, AttributeError, TypeError):
        return "연결 설정 불완전"
    return "대조 완료 · 실행 전 별도 승인 필요"


def claim(root, aliases, job):
    owner, alias, name = job
    base = inside(root, aliases[alias])
    target = inside(base, name)
    if not target.is_file():
        raise ValueError("실습 파일 없음")
    key = os.path.normcase(str(target))
    with closing(sqlite3.connect(root / "claims.sqlite")) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS claims(path TEXT PRIMARY KEY, owner TEXT NOT NULL)")
        try:
            db.execute("INSERT INTO claims VALUES (?, ?)", (key, owner))
        except sqlite3.IntegrityError:
            current, = db.execute("SELECT owner FROM claims WHERE path=?", (key,)).fetchone()
            return {"acquired": False, "owner": current, "reason": "같은 파일 쓰기 선점 중"}
    target.write_text(owner, encoding="utf-8")
    receipt = {"acquired": True, "owner": owner, "path": target.relative_to(root).as_posix(),
               "evidence": target.read_text(encoding="utf-8")}
    return receipt
