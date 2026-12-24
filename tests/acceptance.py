"""작은 독립 사본에서만 이력과 결함 표본을 만든다."""
import json
import multiprocessing as mp
import os
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import control
import handoff
import model

PUBLIC = ("commands", "guide", "docs", "config", "templates", "examples", "tools", "rules", "tests")


def worker(root, sample, job, barrier, queue):
    barrier.wait(timeout=15)
    queue.put(control.claim(root, sample["aliases"], job))


def snapshot(base):
    return {p.relative_to(base): handoff.digest(p) for p in base.rglob("*") if p.is_file()}


class Checks(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        for name in PUBLIC:
            shutil.copytree(ROOT / name, self.base / name,
                            ignore=shutil.ignore_patterns("local.json", "__pycache__", "*.log"))
        for module in (model, handoff):
            change = patch.object(module, "ROOT", self.base)
            change.start()
            self.addCleanup(change.stop)
        self.data = model.model()

    def cli(self, *args, code=0):
        result = subprocess.run([sys.executable, "-B", *args], cwd=self.base, capture_output=True,
                                env=dict(os.environ, PYTHONIOENCODING="utf-8"), encoding="utf-8")
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        return result.stdout

    def fixture(self):
        run, v = handoff.simulate(self.data, "READ-007", "complete.md", "검토")
        return run, handoff.load(run / "report.json")

    def test_01_clean(self):
        before = snapshot(self.base)
        for n in (1, 2):
            output = self.cli("tools/demo.py", "--case", "handoff")
            self.assertIn("원본 변경 0건", output)
            self.assertIn("기대 결과 FAIL", output)
            self.assertIn("사용 방법 1문단", output)
            self.assertIn(f"RUN-{n:03}", output)
            if n == 1:
                before = {**before, **{p:h for p,h in snapshot(self.base).items() if p.parts[0]=="requests"}}
            after = snapshot(self.base)
            self.assertEqual(before, {p:after[p] for p in before})
            self.assertTrue(all(p.parts[0]=="requests" for p in after.keys()-before.keys()))
        self.assertEqual(len(list(self.base.glob("requests/*/runs/*/report.json"))),4)

    def test_02_failed_report(self):
        run, result = handoff.simulate(self.data, "READ-008", "missing.md", "검토")
        self.assertTrue(handoff.load(run / "report.json")["report_complete"])
        self.assertEqual(result["verification"], "FAIL")
        self.assertEqual(result["blocked_by"], {"다음 인계":["기대 결과"],"검토 기록 열람":[]})
        self.assertEqual(handoff.decide({}, self.data["gates"])["verification"], "NOT_RUN")

    def test_section_boundaries(self):
        gates = self.data["gates"]
        prefix = "  ##\t사용 방법 ##\n실행 명령: test\n\n"
        for boundary in ["## 부록", "##\t부록", "  ## 부록", " # 부록", "<!--", "```", "~~~"]:
            doc = prefix + boundary + "\n기대 결과: 예시\n"
            self.assertEqual(handoff.inspect(doc, gates)["기대 결과"]["status"], "FAIL", boundary)
        doc = prefix + "<!--\n## 다른 절\n-->\n기대 결과: 정상"
        self.assertEqual(handoff.decide(handoff.inspect(doc, gates), gates)["verification"], "PASS")

    def test_report_recovery(self):
        run, report = self.fixture()
        target = run / "verification.json"
        target.unlink()
        result = handoff.recheck(run)
        self.assertTrue(result["recovered"])
        self.assertEqual(handoff.load(target)["verification"], "PASS")
        original = target.read_bytes()
        (self.base/"examples/minimal/complete.md").write_text("변경", encoding="utf-8")
        self.assertEqual(handoff.recheck(run)["verification"], "STALE")
        self.assertEqual(target.read_bytes(), original)
        target.unlink()
        self.assertEqual(handoff.recheck(run)["verification"], "STALE")
        with self.assertRaisesRegex(ValueError, "중복"):
            handoff.accept(run, report)

    def test_03_integrity(self):
        run, report = self.fixture()
        for key in ("request_id", "round", "dispatch_id", "role"):
            with self.assertRaisesRegex(ValueError, "불일치 " + key):
                handoff.review(run, dict(report, **{key:"WRONG-002"}))
        with self.assertRaisesRegex(ValueError, "중복"):
            handoff.accept(run, report)
        with self.assertRaisesRegex(ValueError, "검토 전용"):
            handoff.review(run, dict(report, changes=["brief.md"]))
        for a,b in (("../X","RUN-001"),("READ-007","../RUN-001")):
            with self.assertRaisesRegex(ValueError, "형식"):
                handoff.folder(a,b)
        evidence = run / "evidence.json"
        evidence.rename(run / "hidden.json")
        with self.assertRaisesRegex(ValueError, "증거 누락"):
            handoff.review(run, report)
        (run / "hidden.json").rename(evidence)
        spec = run / "request.json"
        original = spec.read_bytes()
        spec.write_bytes(original + b" ")
        self.assertEqual(handoff.review(run, report)["verification"], "STALE")
        spec.write_bytes(original)
        (self.base/"examples/minimal/complete.md").write_text("변경", encoding="utf-8")
        self.assertEqual(handoff.review(run, report)["verification"], "STALE")
        self.assertIn("STALE", self.cli("tools/demo.py", "--case", "recheck", "--request-id",
                                       "READ-007", "--round", "RUN-001", code=1))

    def test_03_real_path(self):
        parent = self.base / "requests"
        parent.mkdir()
        link = parent / "READ-004"
        redirected = self.base / "unrelated"
        redirected.mkdir()
        if os.name == "nt":
            import _winapi
            _winapi.CreateJunction(str(redirected), str(link))
        else:
            link.symlink_to(redirected, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "실제 경로"):
            handoff.reserve("READ-004")
        self.assertEqual(list(redirected.iterdir()), [])

    def test_missing_draft_cannot_drop_failed_gate(self):
        run, _ = handoff.simulate(self.data, "READ-009", "missing.md", "검토")
        path = run/"request.json"
        spec = handoff.load(path)
        del spec["draft"]
        spec["gates"]["required"].remove("기대 결과")
        spec["gates"]["dependencies"]["다음 인계"].clear()
        path.write_text(json.dumps(spec), encoding="utf-8")
        result = handoff.recheck(run)
        self.assertEqual(result["verification"], "STALE")
        self.assertIn("기대 결과", result["blocked_by"]["다음 인계"])
        self.assertEqual(handoff.load(run/"verification.json")["verification"], "FAIL")

    def jobs(self):
        root = self.base
        (root / "work").mkdir()
        for name in ["brief.md","other.md"]:
            (root / "work" / name).touch()
        return model.config("examples/concurrency/requests.json")

    def test_04_independent(self):
        sample = self.jobs()
        results = [control.claim(self.base, sample["aliases"], j) for j in sample["jobs"][:2]]
        self.assertNotEqual(results[0]["path"], results[1]["path"])
        for job, result in zip(sample["jobs"], results):
            self.assertTrue(result["acquired"])
            self.assertEqual(result["evidence"], job[0])
            self.assertEqual((self.base/result["path"]).read_text(), job[0])

    def test_05_race(self):
        sample = self.jobs()
        ctx = mp.get_context("spawn")
        gate, queue = ctx.Barrier(2), ctx.Queue()
        children = [ctx.Process(target=worker,args=(self.base,sample,sample["jobs"][i],gate,queue))
                    for i in (0,2)]
        for p in children:
            p.start()
        for p in children:
            p.join(25)
            self.assertEqual(p.exitcode, 0)
        loser, winner = sorted([queue.get(timeout=3),queue.get(timeout=3)],key=lambda r:r["acquired"])
        self.assertTrue(winner["acquired"])
        self.assertFalse(loser["acquired"])
        self.assertIn("선점",loser["reason"])
        self.assertEqual(winner["owner"],loser["owner"])
        self.assertEqual((self.base/"work/brief.md").read_text(),winner["owner"])

    @unittest.skipUnless((ROOT/"examples/platform").is_dir(), "NOT_RUN 선택 예제 없음")
    def test_06_notice(self):
        decide = runpy.run_path(str(self.base/"examples/platform/notice.py"))["decision"]
        for now in (9,11):
            self.assertEqual(decide(now,10,False),dict(admin=True,user=False,notify=False))
        self.assertEqual(decide(11,10,True),dict(admin=True,user=True,notify=True))
        self.assertFalse(decide(9,10,True)["notify"])

    def test_07_connection(self):
        role = self.data["profile"]["roles"][1]
        self.assertIn("불완전",control.connection(role))
        self.assertIn("config/local.example.json",control.connection(role))
        self.assertIn("수동 검토 가능",self.cli("tools/demo.py","--case","connection"))
        cfg = self.base / "config/local.json"
        local = dict(version="test",workspaces={"sample":str(self.base)},selectors={"sample":""},
                     executors={"reader":"mock"})
        handoff.write(cfg,local)
        self.assertIn("연결",control.connection(role))
        self.assertIn("selectors.sample",control.connection(role))
        w = dict(id="W",path=str(self.base))
        inventory = dict(version="test",workspaces=[w,w],executors=["mock"])
        self.assertIn("미지정",control.connection(role,inventory))
        local["selectors"]["sample"]="W"
        cfg.write_text(json.dumps(local))
        self.assertIn("목록 미확인",control.connection(role))
        self.assertIn("버전 불일치",control.connection(role,dict(inventory,version="other")))
        self.assertIn("executors.reader",control.connection(role,dict(inventory,executors=[])))
        self.assertIn("0개",control.connection(role,dict(inventory,workspaces=[])))
        self.assertIn("2개",control.connection(role,inventory))
        self.assertIn("모호",control.connection(role,inventory))
        inventory["workspaces"].pop()
        self.assertIn("대조 완료",control.connection(role,inventory))
        w["path"]=str(self.base/"config")
        self.assertIn("폴더 불일치",control.connection(role,inventory))
        cfg.write_text(json.dumps(dict(local,workspaces={"sample":"PRIVATE-RELATIVE"})))
        result = control.connection(role)
        self.assertIn("workspaces.sample",result)
        self.assertNotIn("PRIVATE-RELATIVE",result)

    def test_08_publish(self):
        run, report = self.fixture()
        receipt = dict(id="PUB-01",target="guide")
        with self.assertRaisesRegex(ValueError, "실제 연동"):
            handoff.review(run,report,real=True)
        with self.assertRaisesRegex(ValueError, "승인 없음"):
            handoff.review(run,report,publish=receipt)
        file = self.base/"examples/minimal/complete.md"
        receipt.update(path=str(file),hash=handoff.digest(file))
        approval = dict(receipt,reason="모의 승인")
        handoff.publication(approval,receipt,file)
        for key in ("id","target","path","hash"):
            with self.assertRaisesRegex(ValueError, "불일치 "+key):
                handoff.publication(approval,dict(receipt,**{key:"다름"}),file)
            with self.assertRaisesRegex(ValueError, "불일치 "+key):
                handoff.publication(approval,{k:v for k,v in receipt.items() if k != key},file)
        with self.assertRaisesRegex(ValueError, "실제 경로"):
            handoff.publication(approval,receipt,self.base/"examples/minimal/missing.md")
        file.write_text("수정",encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "파일 변경"):
            handoff.publication(approval,receipt,file)

    def test_10_variant(self):
        optional = self.base / "examples/platform"
        if optional.is_dir():
            optional.rename(self.base / "removed")
        path = self.base / "config/profiles/minimal.json"
        profile = handoff.load(path)
        reviewer = profile["roles"][1]
        reviewer.update(name="새 검토자",id="second-reader")
        reviewer["targets"].append(dict(alias="second", path="guide"))
        path.write_text(json.dumps(profile), encoding="utf-8")
        self.cli("tools/build_docs.py")
        self.cli("tools/build_docs.py","--check")
        page = model.read("docs/index.html")
        for text in (page, self.cli("tools/demo.py"), self.cli("tools/demo.py","--case","commands")):
            self.assertIn("새 검토자",text)
            self.assertIn("second-reader",text)
            self.assertIn("second",text.replace("second-reader",""))
            self.assertNotIn("examples/platform",text)
        self.assertFalse((self.base/"docs/examples/platform/index.html").exists())
        if os.environ.get("CHECK_VARIANT_BROWSER"):
            subprocess.run(["node","tests/browser.cjs","--variant"],cwd=self.base,check=True)

    def test_11_build(self):
        original = snapshot(self.base/"docs")
        path = self.base/"commands/quick.md"
        path.write_text(model.read("commands/quick.md").replace("알려","설명해"), encoding="utf-8")
        self.assertIn("불일치 index.html",self.cli("tools/build_docs.py","--check",code=1))
        self.assertEqual(snapshot(self.base/"docs"),original)
        self.cli("tools/build_docs.py")
        self.cli("tools/build_docs.py","--check")
        self.assertIn("설명해",self.cli("tools/demo.py","--case","commands"))
        updated = snapshot(self.base/"docs")
        self.cli("tools/build_docs.py")
        self.assertEqual(snapshot(self.base/"docs"),updated)
        (self.base/"docs/assets/app.js").rename(self.base/"docs/assets/unused.js")
        out = self.cli("tools/build_docs.py","--check",code=1)
        self.assertIn("누락 assets/app.js",out)
        self.assertIn("불필요 assets/unused.js",out)

    def test_12_public(self):
        for path in ("config/local.json","requests/example.txt","logs/demo.log","examples/minimal/local.md"):
            file = self.base/path
            file.parent.mkdir(exist_ok=True)
            file.write_text("private-"+"value", encoding="utf-8")
        public = self.base / "config/profiles/minimal.json"
        profile = handoff.load(public)
        profile["internal_note"] = "private-"+"value"
        public.write_text(json.dumps(profile))
        self.cli("tools/build_docs.py","--check")
        public.write_bytes((ROOT/"config/profiles/minimal.json").read_bytes())
        for folder in ("docs","guide","config","commands","templates","rules","examples"):
            for file in (self.base/folder).rglob("*"):
                if file.is_file() and file.name not in ("local.json","local.md"):
                    text = file.read_text(encoding="utf-8")
                    self.assertNotRegex(text, r"(?i)(?:[a-z]:[\\/](?:users|work)|/home/|private-value|[\w.]+@[\w.]+\.\w+)")
        self.assertNotRegex(model.read("docs/index.html"),r"NOTICE-001|user-web|notification-api")
        self.assertNotRegex(model.read("docs/assets/app.js"),r"innerHTML|fetch\(|XMLHttpRequest|localStorage")


if __name__ == "__main__":
    unittest.main(verbosity=2)
