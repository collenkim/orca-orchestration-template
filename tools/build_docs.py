"""공개 입력만 사용해 정적 문서를 만들거나 임시 결과와 비교한다."""
import argparse
import html
import json
import re
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from model import ROOT, inside, model, read

STEPS = dict(projects="프로젝트", connect="연결 확인", setup="초기 설정", commands="빠른 명령",
             pilot="인계 검증", execute="요청문 작성", resume="재개·완료", manual="수동·복구")
escape = html.escape


def snippet(text):
    return '<div class="snippet"><pre>' + escape(text) + '</pre><button class="copy">복사</button></div>'


def fill(source, values):
    return re.sub(r"@@([A-Z]+)@@", lambda m: values[m[1]], source)


def form_data(data):
    # 브라우저에는 요청 작성에 필요한 필드만 전달한다.
    roles = []
    for role in data["profile"]["roles"]:
        roles.append(dict(description=role["description"], modes=role["modes"],
                          targets=[dict(alias=t["alias"], path=t["path"]) for t in role["targets"]]))
    return dict(profile={"roles": roles},
                flow={k: data["flow"][k] for k in ("modes", "scopes", "assignment")},
                template=data["template"], idPattern=data["idPattern"], roundPattern=data["roundPattern"])


def page(platform, optional):
    data = model(platform)
    profile = data["profile"]
    roles = profile["roles"]
    params = dict(TITLE=escape(profile["title"]), BASE="../../" if platform else "",
                  OTHER="", PROFILE="config/profiles/minimal.json",
                  INTRO="요청을 정리하고 문서를 읽은 뒤, 근거가 충분한지 직접 대조해 보세요.",
                  HANDOFF=snippet(read("templates/handoff.md")))
    if platform:
        params.update(PROFILE="examples/platform/profile.json",
                      INTRO="여러 저장소가 함께 적용할 공개 조건을 가상 시각으로 확인합니다.",
                      OTHER='<a href="../../index.html">← 기본 실습</a>',
                      PILOT="<pre>" + escape(read("examples/platform/notice.md")) + "</pre>"
                      + snippet(read("examples/platform/command.md")))
    else:
        if optional:
            params["OTHER"] = '<a href="examples/platform/index.html">선택 예제 열기 ↗</a>'
        samples = []
        for name in profile["samples"]:
            if name not in ("complete.md", "missing.md"):
                raise ValueError("공개 표본 목록 이탈")
            samples.append(f'<h3>{name}</h3><pre>{escape(read("examples/minimal/"+name))}</pre>')
        params["PILOT"] = ("<p>" + escape(read("examples/minimal/request.md")) + "</p>"
                           + snippet(data["command"]) + "<p>" + escape(read("examples/minimal/expected.md"))
                           + "</p>" + "".join(samples))
    for key, name in dict(CLI="connect", DISPATCH="dispatch", CHECK="check", BUILD="build", LOCK="lock").items():
        params[key] = snippet(read(f"commands/{name}.md"))
    cards, quick = [], []
    for role in roles:
        targets = "".join(f'<li>{escape(t["alias"])} · <code>{escape(t["path"])}</code></li>'
                          for t in role["targets"])
        cards.append(f'<article><small>{escape(role["id"])} · {escape(role["executor"])}</small>'
                     f'<h3>{escape(role["name"])}</h3>{escape(role["scope"])}<ul>{targets}</ul></article>')
        quick.append("<h2>" + escape(role["name"]) + "</h2>" +
                     "".join("<h3>" + escape(k) + "</h3>" + snippet(v) for k, v in role["quick"]))
    params["ROLES"] = "".join(cards)
    params["QUICK"] = "".join(quick)
    params["FLOW"] = " → ".join('<span>' + escape(roles[s["role"]]["name"] + " · " + s["label"])
                                + "</span>" for s in data["flow"]["sequence"])
    nav, steps = [], []
    for index, (key, name) in enumerate(STEPS.items(), 1):
        nav.append(f'<a href="#{key}"><b>{index:02}</b>{name}</a>')
        body = fill(read(f"guide/steps/{key}.html"), params)
        steps.append(f'<section id="{key}"><div class="eyebrow">{index:02} / {name}</div>{body}</section>')
    params.update(NAV="".join(nav), STEPS="\n".join(steps),
                  DATA=json.dumps(form_data(data), ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e"))
    return fill(read("guide/index.template.html"), params)


def generate(out):
    optional = inside(ROOT, "examples/platform", exact=True).exists()
    files = {"index.html": page(False, optional), "assets/guide.svg": read("guide/images/guide.svg"),
             "assets/style.css": read("guide/style.css"), "assets/app.js": read("guide/app.js")}
    if optional:
        files["examples/platform/index.html"] = page(True, True)
    for name, body in files.items():
        path = inside(out, name, exact=True)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes((body + "\n").encode("utf-8"))
    return files.keys()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    dest = inside(ROOT, "docs", exact=True)
    if not args.check:
        files = generate(dest)
        old = inside(dest, "examples/platform/index.html", exact=True)
        if "examples/platform/index.html" not in files and old.is_file():
            old.unlink()
        print("가이드 생성 완료", len(files))
        return 0
    with TemporaryDirectory() as temp:
        build = Path(temp).resolve()
        expected = set(generate(build))
        existing = {p.relative_to(dest).as_posix() for p in dest.rglob("*") if p.is_file() or p.is_symlink()}
        issues = []
        for name in sorted(existing | expected):
            if name not in existing:
                issues.append("누락 " + name)
            elif name not in expected:
                issues.append("불필요 " + name)
            elif inside(dest, name, exact=True).read_bytes() != (build / name).read_bytes():
                issues.append("불일치 " + name)
        print("\n".join(issues) or "가이드 일치")
        return int(bool(issues))


if __name__ == "__main__":
    sys.exit(main())
