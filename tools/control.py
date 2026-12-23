"""실행자를 호출하지 않는 연결 점검과 임시 작업 영역 선점."""
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from model import config, inside


def connection(role, inventory=None):
    field = "config/local.json"
    try:
        local = config("config/local.json")
        field = "version"
        if not local["version"].strip() or inventory and local["version"] != inventory["version"]:
            return "연결 버전 불일치 · version에 설치 환경에서 조회한 버전을 적으세요."
        field = "executors." + role["id"]
        executor = local["executors"][role["id"]].strip()
        if not executor or inventory and executor not in inventory["executors"]:
            return f"연결 실행자 확인 필요 · {field}에 허용된 실행자를 지정하세요."
        for target in role["targets"]:
            alias = target["alias"]
            field = "selectors." + alias
            selector = local["selectors"][alias].strip()
            if not selector:
                return f"연결 selector 미지정 · {field}에 작업 공간 ID를 지정하세요."
            field = "workspaces." + alias
            path = Path(local["workspaces"][alias])
            if not path.is_absolute():
                return f"연결 폴더 불일치 · {field}에 절대 경로를 적으세요."
            if not inventory:
                continue
            matches = [w for w in inventory["workspaces"] if w["id"] == selector]
            if len(matches) != 1:
                return f"selector 모호 또는 불일치 · selectors.{alias}와 일치하는 항목이 {len(matches)}개입니다. 고유 ID를 확인하세요."
            if not path.is_dir() or not path.samefile(matches[0]["path"]):
                return f"폴더 불일치 · {field}와 조회된 실제 폴더를 대조하세요."
    except FileNotFoundError:
        if field == "config/local.json":
            return "연결 설정 불완전 · config/local.example.json을 config/local.json으로 복사하고 값들을 채우세요."
        return f"연결 폴더 불일치 · {field}의 실제 경로를 확인하세요."
    except (OSError, KeyError, ValueError, AttributeError, TypeError):
        return f"연결 설정 불완전 · {field}의 형식과 조회 결과를 확인하세요."
    if not inventory:
        return "연결 목록 미확인 · 설치 환경에서 버전·실행자·작업 공간 목록을 조회해 대조하세요."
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
