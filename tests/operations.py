"""실제 Orca를 호출하지 않는 소규모 회차 검사."""
import json
import unittest
from unittest.mock import patch

import acceptance
import handoff
import model
import orca_check as oc
from results import collect, validate_plan

SID = "BF3AFFC0-68EB-4377-B8D3-1EC11A9B5057"


def inventory(items, key):
    return {key:items, "truncated":False}


class Operations(unittest.TestCase):
    setUp = acceptance.Checks.setUp
    cli = acceptance.Checks.cli

    def test_outcome(self):
        result = self.cli("tools/demo.py", "--endpoint", "VERIFIED", code=3)
        self.assertIn("COMPLETE_WITH_DISCREPANCY",result)
        out = self.cli("tools/demo.py", "--case", "recheck", "--request-id", "READ-002",
                       "--round", "RUN-001", code=3)
        self.assertIn("다음 인계 보류",out)
        for status in ("STALE","NOT_RUN"):
            gate = {"verification":"FAIL","checks":{"a":{"status":"FAIL"},"b":{"status":status}}}
            self.assertEqual(handoff.outcome(gate,"VERIFY_ONLY","VERIFIED"),"BLOCKED")
        self.assertIn("BLOCKED",self.cli("tools/demo.py"))

    def test_identity(self):
        term = dict(handle="T",worktreeId="W",tabId="tab",leafId="leaf")
        agent = dict(worktreeId="W",paneKey="tab:leaf",orcaSessionId=SID,agent="claude")
        def state(a,t):
            return oc.baseline("W",inventory(a,"agents"),inventory(t,"terminals"))
        self.assertEqual(oc.session_id(SID),oc.session_id("orca_session_id:"+SID.lower()))
        with self.assertRaises(ValueError):
            oc.session_id("task-1")
        with self.assertRaisesRegex(ValueError,"중복"):
            state([agent],[term,term])
        with self.assertRaisesRegex(ValueError,"불완전"):
            oc.rows({"agents":[],"truncated":True},"agents")
        info=dict(runtime="R",worktree="W",instance="I",version="1",path="dir",
                  agent="claude",role="reader",alias="sample")
        worker=dict(runId="run",taskId="task",dispatchId="dispatch",worktreeId="W",
                    terminalHandle="T",agent="claude")
        ids=dict(run_id="run",task_id="task",dispatch_id="dispatch")
        before=dict(info,**state([],[]))
        after=dict(info,**state([agent],[term]))
        self.assertEqual(oc.bind(before,after,worker,ids)["session"],oc.session_id(SID))
        late=dict(info,**state([dict(agent,orcaSessionId=None)],[term]))
        for initial,final,dispatch in [(late,after,worker),(before,dict(after,runtime="X"),worker),
                                       (before,after,dict(worker,taskId="other")),
                                       (before,after,dict(worker,agent="codex"))]:
            with self.assertRaisesRegex(ValueError,"불일치"):
                oc.bind(initial,final,dispatch,ids)

    def test_live_read_only(self):
        w=dict(id="W",path=str(self.base),hostId="local",isArchived=False,instanceId="A")
        local=dict(version="1",selectors={"sample":"id:W"},workspaces={"sample":str(self.base)},executors={})
        data={("status",):dict(app={"running":True},runtime=dict(reachable=True,runtimeId="R")),
              ("--version",):"1", ("worktree","list"):inventory([w],"worktrees"),
              ("worktree","show"):{"worktree":w}, ("agent","installed"):{"agents":[{"id":"claude"},{"id":"codex"}]},
              ("agent","list"):inventory([],"agents"), ("terminal","list"):inventory([],"terminals")}
        def query(*args):
            return data[args[:2]]
        for agent in ("claude","codex"):
            self.assertEqual(oc.snapshot(local,"reader","sample",query)["agent"],agent)
            local["executors"]["reader"]="codex"
        local["executors"]["reader"]="other"
        with self.assertRaisesRegex(ValueError,"미허용"):
            oc.snapshot(local,"reader","sample",query)
        local["executors"].clear()
        w["isArchived"]=True
        with self.assertRaisesRegex(ValueError,"폴더"):
            oc.snapshot(local,"reader","sample",query)

    def prepare(self,endpoint="VERIFIED",agent="claude"):
        self.plan=plan=model.config("templates/task.json")
        with self.assertRaisesRegex(ValueError,"근거"):
            validate_plan(plan,self.data["profile"]["roles"][1])
        if endpoint=="PLAN":
            plan.update(mode="PLAN_ONLY")
        plan.update(plan_review="독립 검토",issue_approval="발행 근거",endpoint=endpoint)
        self.sha=handoff.digest(self.base/"tools/handoff.py")
        plan["checks"]["CHECK-01"]["validator_sha256"]=self.sha
        self.run=handoff.folder("READ-010","RUN-001")
        self.unit=self.run/"units/reader/sample"
        self.unit.mkdir(parents=True)
        handoff.write(self.unit/"task.json",plan)
        self.local=dict(workspaces={"sample":str(self.base)},selectors={"sample":"id:W"},
                        executors={"reader":agent},version="1")
        handoff.write(self.base/"config/local.json",self.local)
        self.state=dict(worktree="W",path=str(self.base),role="reader",alias="sample",agent=agent,
                        runtime="R",instance="I",version="1",handles=[],leaves=[],sessions={})
        self.mail=[]
        self.workers={}
        self.assertEqual(self.call("open"),0)

    def query(self,*args):
        if args==("status",):
            return dict(app={"running":True},runtime=dict(reachable=True,runtimeId=self.state["runtime"]),
                        caller=dict(orcaSessionId="00000000-1111-4444-aaaa-123456789abc"))
        if args[:2]==("orchestration","worker-show"):
            self.assertEqual(args,("orchestration","worker-show","--dispatch",args[3],"--full"))
            return {"dispatch":self.workers[args[3]]}
        self.assertEqual(args,("orchestration","inbox","--terminal","run:run","--limit","50","--full"))
        return {"messages":self.mail}

    def call(self,action,*options,stage="worker",number="RUN-001"):
        args=["orca_check.py",action,"--request-id","READ-010","--round",number,
              "--role","reader","--alias","sample","--stage",stage,*options]
        with patch("sys.argv",args),patch.object(oc,"snapshot",side_effect=lambda *a:dict(self.state)), \
                patch.object(oc,"invoke",side_effect=self.query):
            return oc.main()

    def stage(self,stage,fail=False,different=False):
        sid={"worker":SID,"verifier":"64f97a46-92f1-4871-8fa2-0af30f9a64d7",
             "final":"12f97a46-92f1-4871-8fa2-0af30f9a64d8"}[stage]
        self.assertEqual(self.call("capture",stage=stage),0)
        with self.assertRaises(FileExistsError):
            self.call("capture",stage=stage)
        session=oc.session_id(sid)
        self.state["handles"].append(stage)
        self.state["leaves"].append(stage)
        self.state["sessions"][session]=dict(handle=stage,leaf=stage,agent=self.state["agent"])
        self.workers[stage]=dict(runId="run",taskId="task-"+stage,dispatchId=stage,agent=self.state["agent"],
                                worktreeId="W",terminalHandle=stage)
        self.assertEqual(self.call("bind","--run-id","run","--task-id","task-"+stage,
                                   "--dispatch-id",stage,stage=stage),0)
        binding=handoff.load(self.unit/(stage+"-bind.json"))
        ids={k:binding[k] for k in ("run_id","task_id","dispatch_id")}
        inputs=oc.files(self.plan,self.base)
        result=model.config("templates/worker-result.json")
        result.update(**ids,task_hash=binding["task_hash"],session_id=session,report_complete=True,inputs=inputs)
        check=result["checks"]["CHECK-01"]
        folder=self.unit/"evidence"/stage
        folder.mkdir(parents=True)
        for log,body in [(check,stage),(check["normal"],"normal"),(check["defect"],"기대 결과 누락")]:
            path=folder/log["file"]
            path.write_text(body,encoding="utf-8")
            log["hash"]=handoff.digest(path)
        check.update(status="PASS",reason="확인",actual=check["expected"],exit_code=0,
                     validator_sha256=self.sha,input_sha256=oc.fingerprint(inputs))
        if fail:
            check.update(status="FAIL",reason="불일치",actual="누락",exit_code=1,assertion="필수 문단 누락")
        if stage!="worker":
            text="예상 문단 존재" if different else check["expected"]
            check["independent_expected"]=text
            exp=dict(**ids,task_hash=binding["task_hash"],session_id=session,input_sha256=oc.fingerprint(inputs),
                     checks={"CHECK-01":dict(ac="AC-01",independent_expected=text,counterexample="누락")})
            path=self.unit/(stage+"-expectations.json")
            handoff.write(path,exp)
            result["expectations_sha256"]=handoff.digest(path)
            self.mail.append(dict(type="question",from_handle="dispatch:"+stage,to_handle="run:run",
                             body="EXPECT "+handoff.digest(path),created_at="2020-01-01T00:00:00Z"))
            self.assertEqual(self.call("freeze",stage=stage),0)
        handoff.write(self.unit/(stage+"-result.json"),result)
        self.mail.append(dict(type="worker_done",from_handle=stage,to_handle="run:run",**ids,
                         payload=dict(**ids,outcome="succeeded"),created_at="2099-01-01T00:00:00Z"))
        return result

    def save(self,final=False):
        from results import assess
        token=oc.fingerprint(assess(self.unit,self.plan,self.local,self.query,final))
        self.assertEqual(self.call("collect",stage="final" if final else "worker"),0)
        self.assertFalse((self.unit/("final-review.json" if final else "handoff.json")).exists())
        return self.call("collect","--write","--proof",token,stage="final" if final else "worker")

    def test_plan_only(self):
        self.prepare("PLAN")
        with self.assertRaisesRegex(ValueError,"배정 금지"):
            self.call("capture")
        self.assertEqual(self.call("close"),0)
        self.assertEqual(handoff.load(self.run/"completion.json")["status"],"PLAN")
        self.assertFalse((self.unit/"worker-before.json").exists())

    def test_codex_controls(self):
        self.prepare(agent="codex")
        self.stage("worker")
        result=self.stage("verifier")
        check=result["checks"]["CHECK-01"]
        path=self.unit/"verifier-result.json"
        check["defect"]["exit_code"]=0
        path.write_text(json.dumps(result))
        with self.assertRaisesRegex(ValueError,"결함"):
            self.call("collect")
        check["defect"]["exit_code"]=1
        path.write_text(json.dumps(result))
        self.assertEqual(self.save(),0)

    def test_operator_sequence(self):
        self.prepare()
        self.stage("worker",True)
        self.stage("verifier",True)
        with self.assertRaisesRegex(ValueError,"소급"):
            self.call("freeze",stage="verifier")
        self.assertEqual(self.save(),3)
        self.assertEqual(handoff.load(self.unit/"handoff.json")["blocked_by"]["다음 인계"],["CHECK-01"])
        self.assertEqual(self.call("close"),3)

    def test_collection(self):
        self.prepare()
        self.stage("worker")
        result=self.stage("verifier")
        path=self.unit/"verifier-result.json"
        log=self.unit/"evidence/verifier/CHECK-01.log"
        for faulty,reason in [(dict(result,checks={}),"검사 없음"),(dict(result,round="RUN-002"),"배정"),
                              (dict(result,changes=["other"]),"변경"),(dict(result,inputs={}),"STALE"),
                              (dict(result,session_id="worker"),"배정")]:
            path.write_text(json.dumps(faulty))
            with self.assertRaisesRegex(ValueError,reason):
                self.call("collect")
        path.write_text(json.dumps(result))
        log.write_text("edited")
        with self.assertRaisesRegex(ValueError,"증거"):
            self.call("collect")
        log.write_text("verifier")
        with self.assertRaisesRegex(ValueError,"사전 검사"):
            self.call("collect","--write","--proof","wrong")
        self.assertEqual(self.save(),0)
        with self.assertRaises(FileExistsError):
            self.call("collect")
        dependent=dict(self.plan,role="design",requires=[dict(role="reader",alias="sample",
                        handoff_hash=handoff.digest(self.unit/"handoff.json"))])
        oc.dependencies(self.run,dependent,self.local)
        (self.base/self.plan["inputs"][0]).write_text("changed")
        with self.assertRaisesRegex(ValueError,"STALE"):
            oc.dependencies(self.run,dependent,self.local)

    def test_final(self):
        self.prepare("FINAL")
        self.stage("worker")
        self.stage("verifier")
        self.assertEqual(self.save(),0)
        with self.assertRaises(FileNotFoundError):
            self.call("close")
        with self.assertRaisesRegex(ValueError,"승인 없음"):
            self.call("capture",stage="final")
        self.assertEqual(self.call("approve-final","--approval","최종 검토 승인"),0)
        self.stage("final")
        self.assertEqual(self.save(True),0)
        self.assertEqual(self.call("close"),0)

    def test_final_discrepancy(self):
        self.prepare("FINAL")
        self.stage("worker",True)
        self.stage("verifier",True)
        self.assertEqual(self.save(),1)
        with self.assertRaisesRegex(ValueError,"미통과"):
            self.call("approve-final","--approval","승인")
        path=self.unit/"handoff.json"
        gate=handoff.load(path)
        gate["outcome"]="COMPLETE"
        path.write_text(json.dumps(gate))
        with self.assertRaisesRegex(ValueError,"회수 결과 변경"):
            self.call("approve-final","--approval","승인")

    def test_final_defect(self):
        self.prepare("FINAL")
        self.stage("worker")
        self.stage("verifier")
        self.assertEqual(self.save(),0)
        self.assertEqual(self.call("approve-final","--approval","최종 검토 승인"),0)
        (self.unit/"defect.json").write_text("{}")
        with self.assertRaisesRegex(ValueError,"결함"):
            self.call("capture",stage="final")
        with self.assertRaisesRegex(ValueError,"결함"):
            self.call("close")

    def test_missing_or_conflicting_proof(self):
        self.prepare()
        self.stage("worker")
        result=self.stage("verifier")
        self.state["runtime"]="changed"
        with self.assertRaisesRegex(ValueError,"런타임"):
            self.call("collect")
        self.state["runtime"]="R"
        done=self.mail.pop()
        with self.assertRaisesRegex(ValueError,"worker_done"):
            self.call("collect")
        self.mail.append(done)
        path=self.unit/"verifier-result.json"
        c=result["checks"]["CHECK-01"]
        c["independent_expected"]="변조"
        path.write_text(json.dumps(result))
        with self.assertRaisesRegex(ValueError,"고정"):
            self.call("collect")
        c["independent_expected"]=c["expected"]
        c["defect"]["exit_code"]=0
        path.write_text(json.dumps(result))
        with self.assertRaisesRegex(ValueError,"결함"):
            self.call("collect")
        c.update(status="FAIL",exit_code=2,actual="오류",assertion="실행 불가")
        path.write_text(json.dumps(result))
        with self.assertRaisesRegex(ValueError,"NOT_RUN"):
            self.call("collect")
        self.assertFalse((self.unit/"handoff.json").exists())

    def test_second_reading(self):
        self.prepare()
        self.stage("worker")
        result=self.stage("verifier",different=True)
        c=result["checks"]["CHECK-01"]
        cov=dict(conditions=[dict(id="C1",quotes=["예상 문단 존재"],verdict="MET",reason="문단 확인")],additional=[])
        c["coverage"]=cov
        (self.unit/"verifier-result.json").write_text(json.dumps(result))
        with self.assertRaisesRegex(ValueError,"별도 판정 필요"):
            self.call("collect")
        second=dict(dispatch_id="verifier",expectations_sha256=result["expectations_sha256"],
                    coverage_sha256=oc.fingerprint({"CHECK-01":cov}),
                    session_id=oc.session_id(self.query("status")["caller"]["orcaSessionId"]),
                    checks={"CHECK-01":dict(conditions={"C1":dict(verdict="MET",reason="문단 확인")},additional=[])})
        path=self.unit/"verifier-coverage.json"
        path.write_text(json.dumps(second))
        with self.assertRaisesRegex(ValueError,"복사"):
            self.call("collect")
        second["checks"]["CHECK-01"]["conditions"]["C1"]["reason"]="두 번째 문단에서 확인함"
        for bad in (dict(second,session_id="wrong"),dict(second,checks={"CHK-02":{}})):
            path.write_text(json.dumps(bad))
            with self.assertRaisesRegex(ValueError,"별도 판정 지문"):
                self.call("collect")
        path.write_text(json.dumps(second))
        self.assertEqual(self.save(),0)


    def test_blocked_and_parent(self):
        self.prepare()
        self.stage("worker")
        args=["--close","blocked","--approval","중단 승인","--reason","미회수","--worker-state","terminated"]
        with self.assertRaisesRegex(ValueError,"종료 미확인"):
            self.call("close",*args)
        next_unit=handoff.folder("READ-010","RUN-002")/"units/reader/sample"
        next_unit.mkdir(parents=True)
        handoff.write(next_unit/"task.json",dict(self.plan,round="RUN-002"))
        with self.assertRaisesRegex(ValueError,"열린 회차"):
            self.call("open","--parent","RUN-001",number="RUN-002")
        self.workers["worker"]["state"]="terminated"
        self.assertEqual(self.call("close",*args),0)
        with self.assertRaisesRegex(ValueError,"상위 회차"):
            self.call("open",number="RUN-002")
        self.assertEqual(self.call("open","--parent","RUN-001",number="RUN-002"),0)
        with self.assertRaisesRegex(ValueError,"종료 회차"):
            self.call("capture")

    def test_endpoints_and_agents(self):
        self.assertEqual(oc.guidance_for("claude"),["AGENTS.md","rules/common.md","CLAUDE.md"])
        self.assertEqual(oc.guidance_for("codex"),["AGENTS.md","rules/common.md"])
        with self.assertRaisesRegex(ValueError,"미허용"):
            oc.guidance_for("other")
        plan=model.config("templates/task.json")
        c=plan["checks"].pop("CHECK-01")
        c["validator_sha256"]=handoff.digest(self.base/c["validator"])
        plan["checks"]["CHK-1-WCP-01"]=c
        plan.update(plan_review="review",issue_approval="approved",publication_file=plan["inputs"][0],
                    approval={"reason":"approved"})
        for mode,role_id,ends in [("PLAN_ONLY","lead",["PLAN","REVIEWED"]),
                ("PUBLISH_ONLY","reader",["PUBLISHED","FINAL"]),
                ("IMPLEMENT_ONLY","web",["REVIEWED","ISSUED","VERIFIED","FINAL"])]:
            role=next(r for r in model.model(True)["profile"]["roles"] if r["id"]==role_id)
            for end in ends:
                validate_plan(dict(plan,mode=mode,endpoint=end),role)
        with self.assertRaisesRegex(ValueError,"종료점"):
            validate_plan(dict(plan,endpoint="ISSUED"),self.data["profile"]["roles"][1])


if __name__=="__main__":
    unittest.main(verbosity=2)
