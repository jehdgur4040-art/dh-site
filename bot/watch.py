# -*- coding: utf-8 -*-
"""
DH 실거래 알림 봇

관심 단지에 새 아파트 매매 실거래가 신고되면 텔레그램으로 알려 줍니다.
GitHub Actions가 하루 두 번 자동으로 실행하고, 내 컴퓨터에서 직접 돌려도 됩니다.

필요한 값 (환경변수):
    DATA_GO_KR_KEY      공공데이터포털 일반 인증키(Decoding)
    TELEGRAM_BOT_TOKEN  텔레그램 봇 토큰 (BotFather 에서 받음)
    TELEGRAM_CHAT_ID    알림 받을 내 채팅 번호

실행:
    python bot/watch.py            ← 새 거래 확인 후 알림
    python bot/watch.py --dry-run  ← 알림은 안 보내고 화면에만 출력
    python bot/watch.py --test     ← 텔레그램 연결 시험 메시지 1개
"""
import os, sys, json, time, datetime, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BOT = ROOT / "bot"
SEEN = BOT / "seen.json"
TRADES = ROOT / "data" / "trades.json"
SITE = "https://jehdgur4040-art.github.io/dh-site/"
URL = "https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade"
CHECK_MONTHS = 3   # 신고는 계약 후 30일 안에 하니까 이번 달 포함 3개월이면 충분


def txt(it, tag):
    el = it.find(tag)
    return (el.text or "").strip() if el is not None and el.text else ""


def months_back(n, today=None):
    d = (today or datetime.date.today()).replace(day=1)
    out = []
    for _ in range(n):
        out.append(d.strftime("%Y%m"))
        d = (d - datetime.timedelta(days=1)).replace(day=1)
    return out


def get(url, tries=5):
    for n in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return r.read().decode("utf-8")
        except OSError:
            if n == tries - 1:
                raise
            time.sleep(4 * (n + 1))


def fetch_month(key, lawd, ymd):
    items, page = [], 1
    while True:
        q = urllib.parse.urlencode({"serviceKey": key, "LAWD_CD": lawd, "DEAL_YMD": ymd,
                                    "pageNo": page, "numOfRows": 500})
        root = ET.fromstring(get(f"{URL}?{q}"))
        code = root.findtext(".//resultCode") or root.findtext(".//returnReasonCode") or ""
        if code not in ("00", "000"):
            msg = root.findtext(".//resultMsg") or root.findtext(".//returnAuthMsg") or ""
            raise RuntimeError(f"API 오류 ({code}) {msg}")
        got = root.findall(".//item")
        items += got
        total = int(root.findtext(".//totalCount") or 0)
        if page * 500 >= total or not got:
            return items
        page += 1


def parse(it):
    try:
        return {
            "apt": txt(it, "aptNm"),
            "umd": txt(it, "umdNm"),
            "jibun": txt(it, "jibun"),
            "price": int(txt(it, "dealAmount").replace(",", "")),
            "area": float(txt(it, "excluUseAr")),
            "floor": int(txt(it, "floor") or 0),
            "dong": txt(it, "aptDong"),
            "built": int(txt(it, "buildYear") or 0),
            "deal": txt(it, "dealingGbn"),
            "date": f"{txt(it,'dealYear')}-{int(txt(it,'dealMonth')):02d}-{int(txt(it,'dealDay')):02d}",
            "cancel": txt(it, "cdealDay") if txt(it, "cdealType") else "",
        }
    except ValueError:
        return None


def key_of(t):
    # 같은 거래를 알아보는 이름표: 단지·날짜·층·면적·가격
    return f"{t['apt']}|{t['date']}|{t['floor']}|{t['area']:.2f}|{t['price']}"


def won(man):
    eok, rest = divmod(man, 10000)
    if eok and rest:
        return f"{eok}억 {rest:,}만"
    return f"{eok}억" if eok else f"{rest:,}만"


def describe(t, history):
    """새 거래 한 건을 알림 문장으로 만들기. history 는 같은 단지 예전 거래들."""
    same = [h for h in history if h["apt"] == t["apt"] and abs(h["area"] - t["area"]) < 1
            and key_of(h) != key_of(t)]
    same.sort(key=lambda h: h["date"], reverse=True)
    lines = [f"🏠 <b>{t['apt']}</b>",
             f"전용 {t['area']:.2f}㎡ (약 {t['area']/3.3058:.1f}평) · {t['floor']}층" + (f" · {t['dong']}동" if t["dong"] else ""),
             f"💰 <b>{won(t['price'])}원</b>  (계약 {t['date'][5:].replace('-', '/')})"]
    tags = []
    if same:
        prev = same[0]
        diff = t["price"] - prev["price"]
        arrow = "▲" if diff > 0 else ("▼" if diff < 0 else "＝")
        lines.append(f"직전 같은 평형 {won(prev['price'])} ({prev['date'][5:].replace('-', '/')}) 대비 {arrow} {won(abs(diff)) if diff else '보합'}")
        if t["price"] > max(h["price"] for h in same):
            tags.append("🔥 이 평형 최고가")
    else:
        tags.append("이 평형 첫 기록")
    if t.get("deal") == "직거래":
        tags.append("직거래")
    if tags:
        lines.append(" · ".join(tags))
    return "\n".join(lines)


def send(text, dry):
    if dry:
        print("----- 알림 -----\n" + text + "\n")
        return
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID")
    if not token or not chat:
        raise SystemExit("TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID 가 없어요.")
    data = urllib.parse.urlencode({"chat_id": chat, "text": text, "parse_mode": "HTML",
                                   "disable_web_page_preview": "true"}).encode()
    for n in range(3):
        try:
            with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/sendMessage", data, timeout=20) as r:
                if json.load(r).get("ok"):
                    return
        except OSError as e:
            if n == 2:
                raise SystemExit(f"텔레그램 전송 실패: {e}")
            time.sleep(3)


def wanted(t, cfg):
    if cfg["dong"] not in t["umd"]:
        return False
    names = [a.replace(" ", "") for a in cfg.get("apts") or []]
    return not names or any(n in t["apt"].replace(" ", "") for n in names)


def merge_site_data(fresh_by_month):
    """사이트 지도에 쓰는 data/trades.json 도 최신 거래로 바꿔 줌."""
    if not TRADES.exists():
        return
    d = json.loads(TRADES.read_text(encoding="utf-8"))
    months = set(fresh_by_month)
    keep = [t for t in d["trades"] if t["date"][:7].replace("-", "") not in months]
    for rows in fresh_by_month.values():
        keep += [{k: v for k, v in t.items() if k != "cancel"} for t in rows if not t["cancel"]]
    keep.sort(key=lambda t: t["date"], reverse=True)
    d["trades"] = keep
    d["months"] = sorted(set(d.get("months", [])) | months)
    d["updated"] = datetime.date.today().isoformat()
    TRADES.write_text(json.dumps(d, ensure_ascii=False, indent=0), encoding="utf-8")


def main():
    dry = "--dry-run" in sys.argv
    if "--test" in sys.argv:
        send("✅ DH 실거래 알림 봇이 연결됐어요.\n관심 단지에 새 거래가 신고되면 여기로 알려 드릴게요.", dry)
        return
    key = os.environ.get("DATA_GO_KR_KEY") or (sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else "")
    if not key:
        raise SystemExit("DATA_GO_KR_KEY(공공데이터포털 인증키)가 없어요.")
    cfg = json.loads((BOT / "watchlist.json").read_text(encoding="utf-8"))
    seen = json.loads(SEEN.read_text(encoding="utf-8")) if SEEN.exists() else None
    first_run = seen is None
    seen = seen or {"trades": [], "cancels": []}
    seen_t, seen_c = set(seen["trades"]), set(seen["cancels"])

    fresh, rows_all = {}, []
    for ymd in months_back(CHECK_MONTHS):
        rows = [t for t in (parse(i) for i in fetch_month(key, cfg["region_code"], ymd)) if t]
        rows = [t for t in rows if cfg["dong"] in t["umd"]]
        fresh[ymd] = rows
        rows_all += rows
        print(f"{ymd}: {cfg['dong']} {len(rows)}건")

    history = json.loads(TRADES.read_text(encoding="utf-8"))["trades"] if TRADES.exists() else []
    history = [h for h in history if h["date"][:7].replace("-", "") not in fresh] + [t for t in rows_all if not t["cancel"]]

    new = [t for t in rows_all if not t["cancel"] and key_of(t) not in seen_t and wanted(t, cfg)]
    cancels = [t for t in rows_all if t["cancel"] and key_of(t) not in seen_c and wanted(t, cfg)]
    new.sort(key=lambda t: t["date"])

    if first_run:
        send(f"✅ DH 실거래 알림 봇 시작\n최근 {CHECK_MONTHS}개월 {cfg['dong']} 거래 {len(rows_all)}건을 기억했어요.\n"
             f"이제부터 새로 신고되는 거래만 알려 드릴게요.\n{SITE}", dry)
    else:
        for t in new:
            send(describe(t, history), dry)
        if cfg.get("also_cancel", True):
            for t in cancels:
                send(f"⚠️ <b>거래 취소(해제) 신고</b>\n{t['apt']} {t['area']:.2f}㎡ {t['floor']}층 {won(t['price'])}원\n"
                     f"계약 {t['date']} → 해제 {t['cancel']}", dry)
        if new:
            send(f"오늘 새 거래 {len(new)}건 · 지도에서 보기 👉 {SITE}apt.html", dry)
    print(f"새 거래 {len(new)}건, 취소 {len(cancels)}건" + (" (첫 실행이라 알림 없이 기억만 함)" if first_run else ""))

    if not dry:
        # 오래된 기록은 6개월 지나면 지움(파일이 계속 커지지 않게)
        cutoff = (datetime.date.today() - datetime.timedelta(days=200)).isoformat()
        all_t = seen_t | {key_of(t) for t in rows_all if not t["cancel"]}
        all_c = seen_c | {key_of(t) for t in rows_all if t["cancel"]}
        SEEN.write_text(json.dumps({
            "updated": datetime.datetime.now().isoformat(timespec="minutes"),
            "trades": sorted(k for k in all_t if k.split("|")[1] >= cutoff),
            "cancels": sorted(k for k in all_c if k.split("|")[1] >= cutoff),
        }, ensure_ascii=False, indent=0), encoding="utf-8")
        merge_site_data(fresh)


if __name__ == "__main__":
    main()
