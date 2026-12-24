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

    def test_operator_sequence(self):
        plan=model.config("templates/task.json")
        plan.update(plan_review="검토 근거",issue_approval="발행 근거")
        unit=handoff.folder("READ-010","RUN-001")/"units/reader/sample"
        unit.mkdir(parents=True)
        handoff.write(unit/"task.json",plan)
        handoff.write(self.base/"config/local.json",dict(workspaces={"sample":str(self.base)},
                      selectors={"sample":"id:W"},executors={"reader":"claude"},version="1"))
        args=["--request-id","READ-010","--round","RUN-001","--role","reader","--alias","sample"]
        state=dict(worktree="W",path=str(self.base),role="reader",alias="sample",agent="claude",
                   runtime="R",instance="I",version="1",handles=[],leaves=[],sessions={})
        for stage,sid in (("worker",SID),("verifier","64f97a46-92f1-4871-8fa2-0af30f9a64d7")):
            options=[*args,"--stage",stage]
            with patch("sys.argv",["orca_check.py","capture",*options]), patch.object(oc,"snapshot",return_value=state):
                self.assertEqual(oc.main(),0)
                with self.assertRaises(FileExistsError):
                    oc.main()
            session=oc.session_id(sid)
            state["handles"].append(stage)
            state["leaves"].append(stage)
            state["sessions"][session]=dict(handle=stage,leaf=stage,agent="claude")
            dispatch=dict(runId="run",taskId="task-"+stage,dispatchId=stage,agent="claude",
                          worktreeId="W",terminalHandle=stage)
            with patch("sys.argv",["orca_check.py","bind",*options,"--run-id","run","--task-id",
                                   "task-"+stage,"--dispatch-id",stage]), patch.object(oc,"snapshot",return_value=state), \
                    patch.object(oc,"invoke",return_value={"dispatch":dispatch}) as query:
                self.assertEqual(oc.main(),0)
                query.assert_called_once_with("orchestration","worker-show","--dispatch",stage,"--full")
            result=model.config("templates/worker-result.json")
            binding=handoff.load(unit/(stage+"-bind.json"))
            result.update({k:binding[k] for k in ("run_id","task_id","dispatch_id","task_hash","session")})
            result.update(report_complete=True,inputs=oc.files(plan,self.base))
            evidence=unit/"evidence"/stage/"CHECK-01.log"
            evidence.parent.mkdir(parents=True)
            evidence.write_text("intentional failure")
            result["checks"]["CHECK-01"].update(status="FAIL",reason="불일치",actual="누락",
                exit_code=1,assertion="필수 문단 누락",hash=handoff.digest(evidence))
            handoff.write(unit/(stage+"-result.json"),result)
        with patch("sys.argv",["orca_check.py","collect",*args]):
            self.assertEqual(oc.main(),3)
        self.assertEqual(handoff.load(unit/"handoff.json")["blocked_by"]["다음 인계"],["CHECK-01"])

    def test_collection(self):
        plan=model.config("templates/task.json")
        role=self.data["profile"]["roles"][1]
        with self.assertRaisesRegex(ValueError,"근거"):
            validate_plan(plan,role)
        plan.update(plan_review="별도 대조",issue_approval="모의 승인")
        validate_plan(plan,role)
        unit=self.base/"units/reader/sample"
        unit.mkdir(parents=True)
        local=dict(workspaces={"sample":str(self.base)},selectors={"sample":"W"})
        handoff.write(unit/"task.json",plan)
        task_hash=handoff.digest(unit/"task.json")
        inputs=oc.files(plan,self.base)
        for stage in ("worker","verifier"):
            before=dict(task_hash=task_hash,runtime="R",path=str(self.base),worktree="W",inputs=inputs)
            binding=dict(run_id="run",task_id=stage,dispatch_id=stage,session=stage)
            handoff.write(unit/(stage+"-before.json"),before)
            handoff.write(unit/(stage+"-bind.json"),dict(binding,runtime="R",task_hash=task_hash))
            result=model.config("templates/worker-result.json")
            result.update(**binding,task_hash=task_hash,inputs=inputs,report_complete=True)
            log=unit/"evidence"/stage/"CHECK-01.log"
            log.parent.mkdir(parents=True)
            log.write_text(stage)
            c=result["checks"]["CHECK-01"]
            c.update(status="PASS",reason="확인",actual=c["expected"],exit_code=0,hash=handoff.digest(log))
            handoff.write(unit/(stage+"-result.json"),result)
        path=unit/"verifier-result.json"
        for faulty,reason in [(dict(result,checks={}),"검사 없음"),(dict(result,round="RUN-002"),"배정"),
                              (dict(result,changes=["other"]),"변경"),(dict(result,inputs={}),"STALE"),
                              (dict(result,session="worker"),"배정")]:
            path.write_text(json.dumps(faulty))
            with self.assertRaisesRegex(ValueError,reason):
                collect(unit,plan,local)
        path.write_text(json.dumps(result))
        log.write_text("edited")
        with self.assertRaisesRegex(ValueError,"증거"):
            collect(unit,plan,local)
        log.write_text("verifier")
        self.assertEqual(collect(unit,plan,local),0)
        with self.assertRaises(FileExistsError):
            collect(unit,plan,local)
        dependent=dict(plan,role="design",requires=[dict(role="reader",alias="sample",
                        handoff_hash=handoff.digest(unit/"handoff.json"))])
        oc.dependencies(self.base,dependent,local)
        (self.base/plan["inputs"][0]).write_text("changed")
        with self.assertRaisesRegex(ValueError,"STALE"):
            oc.dependencies(self.base,dependent,local)


if __name__=="__main__":
    unittest.main(verbosity=2)
