"""계획 원문과 별도 검증자의 사전 기대값을 각각 대조한다."""
import hashlib
import json
from datetime import datetime, timezone

from handoff import digest, load, write
from model import inside, require


def fingerprint(value):
    body = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(body.encode()).hexdigest()


def conditions(spec):
    parts = spec["conditions"]
    require(isinstance(parts, list) and parts and all(p["id"].strip() and p["quote"].strip() for p in parts)
            and len({p["id"] for p in parts}) == len(parts)
            and "".join(p["quote"] for p in parts) == spec["expected"], "계획 조건 중복·누락 또는 순서 오류")
    return {p["id"] for p in parts}


def coverage(spec, text, data):
    items, extra = data["conditions"], data["additional"]
    require(isinstance(items, list) and isinstance(extra, list)
            and {i["id"] for i in items} == conditions(spec) and len(items) == len(spec["conditions"]),
            "필수 조건 누락 또는 중복")
    used = set()
    for item in items + extra:
        require(item["verdict"] == "MET" and item["reason"].strip(), "조건 미충족 또는 근거 누락")
        quotes = item["quotes"] if item in items else [item["quote"]]
        require(isinstance(quotes, list) and quotes, "인용 누락")
        for quote in quotes:
            start = text.find(quote)
            require(quote.strip() and start >= 0 and text.find(quote, start+1) < 0, "인용 불일치 또는 모호")
            span = range(start, start+len(quote))
            require(used.isdisjoint(span), "인용 중복")
            used.update(span)
    require(all(i in used or c.isspace() for i,c in enumerate(text)), "독립 기대값에 미대조 문구 존재")


def source(unit, stage, plan, binding, inputs):
    path = inside(unit, stage+"-expectations.json", exact=True)
    data = load(path)
    require(all(data[k] == binding[k] for k in ("dispatch_id","task_id","run_id","task_hash"))
            and data["session_id"] == binding["session"] and data["input_sha256"] == fingerprint(inputs)
            and set(data["checks"]) == set(plan["checks"]), "기대값 배정·입력·검사 불일치")
    for key, item in data["checks"].items():
        require(item["ac"] == plan["checks"][key]["ac"] and item["independent_expected"].strip()
                and item["counterexample"].strip(), "기대값 또는 반례 누락")
    return data, digest(path)


def freeze(unit, stage, plan, binding, inputs, messages):
    from receipts import question, relevant
    require(stage in ("verifier","final"), "독립 세션 필요")
    _, sha = source(unit,stage,plan,binding,inputs)
    q = question(messages,binding,sha)
    require(not relevant(messages,binding,"worker_done")
            and not inside(unit,stage+"-result.json",exact=True).exists(), "완료 후 소급 고정 금지")
    write(unit/(stage+"-freeze.json"), dict(expectations_sha256=sha, binding=binding,
          question_sha256=fingerprint(q), fixed_at=datetime.now(timezone.utc).isoformat()))
    print("EXPECT 고정",sha)


def independent(unit, stage, plan, binding, before, result, messages, done):
    from receipts import question
    frozen = load(inside(unit,stage+"-freeze.json",exact=True))
    data, sha = source(unit,stage,plan,binding,before["inputs"])
    q = question(messages,binding,sha)
    require(frozen["binding"] == binding and frozen["question_sha256"] == fingerprint(q)
            and frozen["expectations_sha256"] == sha == result["expectations_sha256"],
            "고정 기대값 또는 질문 변경")
    fixed = datetime.fromisoformat(frozen["fixed_at"])
    def sent(message):
        value = message.get("created_at", message.get("createdAt"))
        if isinstance(value, (int,float)):
            return datetime.fromtimestamp(value/1000 if value > 10**11 else value, timezone.utc)
        require(isinstance(value,str), "메시지 시점 미확인")
        stamp = datetime.fromisoformat(value.replace("Z","+00:00"))
        require(stamp.tzinfo, "시간대 누락")
        return stamp
    require(sent(q) <= fixed < sent(done), "기대값 고정 순서 불일치")
    differing = {}
    for key, item in data["checks"].items():
        check = result["checks"][key]
        spec = plan["checks"][key]
        text = item["independent_expected"]
        require(check["independent_expected"] == text and check["expected"] == spec["expected"],
                "사전 고정 기대값 또는 계획과 불일치")
        if check["status"] == "PASS" and (text != spec["expected"] or "coverage" in check):
            coverage(spec,text,check["coverage"])
            if text != spec["expected"]:
                differing[key] = check["coverage"]
    if not differing:
        return
    fields = dict(expectations_sha256=sha, dispatch_id=binding["dispatch_id"],
                  coverage_sha256=fingerprint(differing))
    path = inside(unit, stage+"-coverage.json", exact=True)
    require(path.is_file(), "Coordinator 별도 판정 필요 · "+json.dumps(fields))
    review = load(path)
    require(all(review.get(k) == v for k,v in fields.items()) and set(review["checks"]) == set(differing)
            and review["session_id"] == before["coordinator"] != binding["session"],
            "별도 판정 지문·세션·검사 불일치")
    reasons = {"".join(i["reason"].split()).casefold() for c in differing.values()
               for i in c["conditions"] + c["additional"]}
    for key, observed in differing.items():
        other = review["checks"][key]
        require(set(other["conditions"]) == conditions(plan["checks"][key])
                and isinstance(other["additional"],list)
                and len(other["additional"]) == len(observed["additional"]), "별도 판정 조건 불일치")
        for item in list(other["conditions"].values()) + other["additional"]:
            reason = "".join(item["reason"].split()).casefold()
            require(item["verdict"] == "MET" and reason and reason not in reasons, "별도 판정 보류 또는 근거 복사")
