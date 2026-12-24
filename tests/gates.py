"""격리 표본으로 완료 메시지, 독립 판정 및 검사기 오류를 확인한다."""
import json
import unittest
from copy import deepcopy

import acceptance
import handoff
import results
import model


class Gates(unittest.TestCase):
    setUp = acceptance.Checks.setUp

    def test_bad_endpoint_and_checker(self):
        plan=model.config("templates/task.json")
        plan.update(plan_review="검토",issue_approval="승인")
        role=self.data["profile"]["roles"][1]
        check=plan["checks"]["CHECK-01"]
        check.update(validator="tools/handoff.py",validator_sha256=handoff.digest(self.base/"tools/handoff.py"))
        results.validate_plan(plan,role)
        (self.base/"tools/handoff.py").write_text("# changed")
        with self.assertRaisesRegex(ValueError,"STALE"):
            results.validators(plan,self.base)

    def test_exception(self):
        plan=model.config("templates/task.json")
        plan["issue_approval"]="승인"
        role=self.data["profile"]["roles"][1]
        c=plan["checks"]["CHECK-01"]
        sha=handoff.digest(self.base/c["validator"])
        c["validator_sha256"]=sha
        ex=dict(round=plan["round"],check="CHECK-01",registered="NOT_RUN",validator_sha256=sha,
                reason="등록된 검사가 실습 환경에 없음",approval="이 회차의 읽기 전용 표본만 승인")
        c["exception"]=ex
        results.validate_plan(plan,role)
        for change in (dict(round="RUN-002"),dict(check="CHECK-02"),dict(registered="PASS"),
                       dict(approval=""),dict(validator_sha256="0"*64)):
            c["exception"]=dict(ex,**change)
            with self.assertRaisesRegex(ValueError,"예외 승인"):
                results.validate_plan(plan,role)

    def test_conflict(self):
        from expectations import coverage
        spec={"expected":"즉시 차단","conditions":[{"id":"A","quote":"즉시 "},{"id":"B","quote":"차단"}]}
        data={"conditions":[dict(id="A",quotes=["즉시"],verdict="MET",reason="지연 없음"),
                            dict(id="B",quotes=["거부"],verdict="MET",reason="접근 거절")],
              "additional":[dict(quote="로그",verdict="MET",reason="감사 근거")]}
        coverage(spec,"즉시 거부 로그",data)
        for change in ("MISSING","UNCLEAR","CONFLICT"):
            bad=deepcopy(data)
            bad["conditions"][0]["verdict"]=change
            with self.assertRaises(ValueError):
                coverage(spec,"즉시 거부 로그",bad)
        for bad in (dict(data,additional=[]),dict(data,conditions=data["conditions"]*2)):
            with self.assertRaises(ValueError):
                coverage(spec,"즉시 거부 로그",bad)

    def test_mail(self):
        from receipts import completed
        b=dict(run_id="R",task_id="T",dispatch_id="D",handle="terminal")
        payload=dict(run_id="R",task_id="T",dispatch_id="D",outcome="succeeded")
        m=dict(type="worker_done",from_handle="terminal",to_handle="run:R",payload=payload,**{k:b[k] for k in payload if k in b})
        for item in (m,dict(m,payload=json.dumps(payload)),dict(m,from_handle="dispatch:D",payload={"outcome":"succeeded"})):
            completed([item],b)
        for messages in ([],[m,m],[dict(m,payload="{")],[dict(m,from_handle="another")],
                         [dict(m,to_handle="run:X")],[dict(m,payload={})],[dict(m,task_id="X")],
                         [dict(m,payload=dict(payload,run_id="X"))],[dict(m,payload=dict(payload,outcome="failed"))]):
            with self.assertRaises(ValueError):
                completed(messages,b)


if __name__=="__main__":
    unittest.main(verbosity=2)
