"""예약 시각과 별개로 공개 여부를 확인하는 가상 정책."""


def decision(now, scheduled, public):
    return {"admin": True, "user": public, "notify": public and now >= scheduled}


if __name__ == "__main__":
    print("NOTICE-001 · 모의 판정 · 예약 시각 10")
    for now, public in [(9, False), (11, False), (11, True)]:
        result = decision(now, 10, public)
        print("시각", now, "공개" if public else "미공개",
              "· 관리자 조회", "가능" if result["admin"] else "차단",
              "· 사용자 조회", "가능" if result["user"] else "차단",
              "· 발송", "가능" if result["notify"] else "보류")
