#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
qlv2pack.py — 把 QingLv 的情侣飞行棋配置（LGB1 / .dat / .txt）转成 cg-pack/1 内容包

QingLv 格式逆向结果：
    原始字节 = b"LGB1" + zlib.compress(JSON)
    JSON     = {"playerMode": "two", "events": {"a,b": {"name": "...", "description": "..."}}}
    key      = 棋盘坐标对 (a,b)，取值 0..12，a==b 的是关键格

用法：
    python tools/qlv2pack.py configs/SM.dat -o build/packs
    python tools/qlv2pack.py configs/ -o build/packs --star 4
    python tools/qlv2pack.py configs/SM.dat --dump      # 只看解析结果，不写文件
"""

import argparse
import json
import os
import re
import sys
import zlib

MAGIC = b"LGB1"

# ---------------------------------------------------------------- 读取

def load_qlv(path):
    """读 QingLv 配置，返回 dict。兼容 LGB1+zlib、裸 zlib、纯 JSON、GBK。"""
    raw = open(path, "rb").read()

    if raw[:4] == MAGIC:
        return json.loads(zlib.decompress(raw[4:]).decode("utf-8"))

    for enc in ("utf-8", "utf-8-sig", "gbk"):
        try:
            return json.loads(raw.decode(enc))
        except (UnicodeDecodeError, json.JSONDecodeError):
            pass

    try:
        return json.loads(zlib.decompress(raw).decode("utf-8"))
    except Exception:
        pass

    raise ValueError("无法识别 %s 的格式（前 16 字节: %r）" % (path, raw[:16]))


# ---------------------------------------------------------------- 分类

TOUCH_WORDS = (
    "摸", "亲", "吻", "抱", "舔", "碰", "靠", "贴", "握", "搂", "含", "吮",
    "蹭", "揉", "捏", "拍", "抚", "咬", "抵", "夹", "蹭", "压",
)
SPARK_WORDS = (
    "脱", "插", "射", "高潮", "做爱", "操", "进入", "硬", "湿", "骚", "射精",
    "内射", "口交", "后入", "骑", "胸", "腿", "乳", "穴", "根",
)
TRUTH_WORDS = (
    "？", "?", "吗", "什么", "怎么", "为什么", "说", "告诉", "回答",
    "觉得", "喜欢", "想", "最", "有没有", "会不会",
)


def classify(text, default_pool="dare"):
    """按文案特征猜池子：truth / touch / spark / dare。"""
    s = text
    spark_hit = sum(1 for w in SPARK_WORDS if w in s)
    touch_hit = sum(1 for w in TOUCH_WORDS if w in s)
    truth_hit = sum(1 for w in TRUTH_WORDS if w in s)

    if spark_hit >= 2:
        return "spark"
    if truth_hit >= 2 and touch_hit == 0 and spark_hit == 0:
        return "truth"
    if touch_hit >= 2:
        return "touch"
    if default_pool == "auto":
        if truth_hit >= 2:
            return "truth"
        if touch_hit >= 1:
            return "touch"
        return "dare"
    return default_pool


def guess_star(text, base=3, name=""):
    """粗估尺度 1-5：配置标题决定 baseline，文案里的强词往上加。"""
    s = text + name
    star = base
    strong = ("射精", "高潮", "内射", "插入", "鸡巴", "骚逼", "穴", "舔", "深喉", "口交", "做爱")
    soft = ("吻", "抱", "牵手", "说一句", "看一眼", "告诉", "回答")
    if sum(1 for w in strong if w in s) >= 2:
        star += 1
    if sum(1 for w in soft if w in s) >= 2:
        star -= 1
    return max(1, min(5, star))


def clean_tags(name=""):
    """从事件名里抽标签：男方/女方/终点/道具 之类。"""
    tags = []
    m = {"男方": "男", "女方": "女", "终点": "终点", "开局": "开局",
         "惩罚": "惩罚", "奖励": "奖励", "道具": "道具"}
    for k, v in m.items():
        if k in name:
            tags.append(v)
    return tags


# ---------------------------------------------------------------- 转换

def convert(cfg, pack_name=None, default_pool="auto", base_star=3, mode="merge"):
    events = cfg.get("events") or {}
    if not events:
        raise ValueError("配置里没有 events")

    pools = {"truth": [], "dare": [], "touch": [], "sync": [], "spark": [], "punish": []}
    seen = set()

    for key, ev in events.items():
        if not isinstance(ev, dict):
            continue
        desc = (ev.get("description") or "").strip()
        if not desc:
            continue
        norm = re.sub(r"\s+", "", desc)
        if norm in seen:
            continue
        seen.add(norm)

        name = (ev.get("name") or "").strip()
        pool = classify(desc, default_pool)
        card = {
            "text": desc[:300],
            "star": guess_star(desc, base_star, name),
        }
        tags = clean_tags(name)
        if tags:
            card["tags"] = tags
        pools[pool].append(card)

    # 去掉空池
    pools = {k: v for k, v in pools.items() if v}

    if not pools:
        raise ValueError("转换后没有任何卡片")

    return {
        "schema": "cg-pack/1",
        "name": pack_name or "QingLv 迁移包",
        "author": "QingLv → cg-pack",
        "desc": "由 qlv2pack.py 从 QingLv 配置自动转换",
        "mode": mode,
        "pools": pools,
    }


def summarize(pack):
    total = sum(len(v) for v in pack["pools"].values())
    parts = ["%s %d" % (k, len(v)) for k, v in sorted(pack["pools"].items())]
    return "%d 张（%s）" % (total, ", ".join(parts))


# ---------------------------------------------------------------- CLI

def main(argv=None):
    ap = argparse.ArgumentParser(description="QingLv 配置 → cg-pack/1")
    ap.add_argument("src", help=".dat / .txt 文件，或包含它们的目录")
    ap.add_argument("-o", "--out", default="build/packs", help="输出目录（默认 build/packs）")
    ap.add_argument("--pool", default="auto",
                    choices=["auto", "truth", "dare", "touch", "sync", "spark", "punish"],
                    help="强制全部归入某个池（默认 auto 按文案分）")
    ap.add_argument("--star", type=int, default=3, help="基础尺度 1-5（默认 3）")
    ap.add_argument("--mode", default="merge", choices=["merge", "replace"])
    ap.add_argument("--dump", action="store_true", help="只打印不写文件")
    args = ap.parse_args(argv)

    targets = []
    if os.path.isdir(args.src):
        for fn in sorted(os.listdir(args.src)):
            if fn.lower().endswith((".dat", ".txt", ".json")):
                targets.append(os.path.join(args.src, fn))
    else:
        targets.append(args.src)

    if not targets:
        print("没有找到可转换的文件", file=sys.stderr)
        return 1

    if not args.dump:
        os.makedirs(args.out, exist_ok=True)

    ok = 0
    for path in targets:
        base = os.path.splitext(os.path.basename(path))[0]
        try:
            cfg = load_qlv(path)
            pack = convert(cfg, pack_name=base, default_pool=args.pool,
                           base_star=args.star, mode=args.mode)
        except Exception as e:
            print("✗ %-28s %s" % (base, e), file=sys.stderr)
            continue

        if args.dump:
            print("✓ %-28s %s" % (base, summarize(pack)))
            for p, cards in pack["pools"].items():
                for c in cards[:2]:
                    print("    [%s★%d] %s" % (p, c["star"], c["text"][:60]))
        else:
            safe = re.sub(r'[\\/:*?"<>|\s]+', "-", base).strip("-") or "pack"
            dst = os.path.join(args.out, safe + ".json")
            with open(dst, "w", encoding="utf-8") as f:
                json.dump(pack, f, ensure_ascii=False, indent=2)
            print("✓ %-28s %s → %s" % (base, summarize(pack), dst))
        ok += 1

    print("\n完成 %d/%d" % (ok, len(targets)))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
