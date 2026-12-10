#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""gen_extra.py — 纯标准库合成额外音频（不依赖 numpy）

输出 22.05 kHz / mono / PCM 16-bit / WAV，与现有 17 个素材同规格。

生成：
  amb-rain.wav   雨夜环境（无缝循环 12s）—— 窗外雨 + 偶发雨点
  amb-fire.wav   壁炉环境（无缝循环 12s）—— 低频燃烧 + 爆裂
  mus-warm.wav   更暖的音乐床（60 BPM / D 大调，无缝循环 ~16s）
  sfx-page.wav   翻页声
  sfx-bell.wav   轻铃

无缝循环做法：多生成 fade 长度的尾巴，把头尾交叉淡化，接缝处能量连续。
"""
import math
import os
import random
import struct
import wave

SR = 22050
HERE = os.path.dirname(os.path.abspath(__file__))


# ---------------------------------------------------------------- 工具

def norm_peak(x, peak_db=-1.5):
    p = max(1e-12, max(abs(v) for v in x))
    g = (10.0 ** (peak_db / 20.0)) / p
    return [v * g for v in x]


def soft_limit(x, c=0.92):
    return [c * math.tanh(v / c) for v in x]


def write_wav(name, samples):
    x = soft_limit(norm_peak(samples))
    buf = bytearray()
    for v in x:
        i = int(v * 32767.0)
        if i > 32767:
            i = 32767
        elif i < -32768:
            i = -32768
        buf += struct.pack('<h', i)
    path = os.path.join(HERE, name)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(bytes(buf))
    print('[ok] %-14s %6.2fs  %7.1f KB' % (name, len(x) / SR, len(buf) / 1024.0))


def seal_loop(x, fade_s=0.8):
    """头尾交叉淡化，得到无缝循环。"""
    f = int(fade_s * SR)
    n = len(x)
    if n <= f * 2:
        return x
    body = n - f
    out = list(x[:body])
    for i in range(f):
        a = i / float(f)
        out[i] = x[i] * a + x[body + i] * (1.0 - a)
    return out


def one_pole_lp(x, cutoff_hz):
    a = math.exp(-2.0 * math.pi * cutoff_hz / SR)
    y = 0.0
    out = []
    for v in x:
        y = (1.0 - a) * v + a * y
        out.append(y)
    return out


def one_pole_hp(x, cutoff_hz):
    lp = one_pole_lp(x, cutoff_hz)
    return [v - l for v, l in zip(x, lp)]


# ---------------------------------------------------------------- 雨

def make_rain(seconds=12.0):
    n = int(seconds * SR)
    rnd = random.Random(20261210)
    raw = [rnd.uniform(-1.0, 1.0) for _ in range(n)]
    # 高频嘶声（雨声主体）+ 低频隆隆
    hiss = one_pole_hp(raw, 900.0)
    hiss = one_pole_lp(hiss, 7000.0)
    body = one_pole_lp(raw, 320.0)
    out = [h * 0.55 + b * 0.42 for h, b in zip(hiss, body)]

    # 偶发雨点：短促高频衰减
    drops = int(seconds * 7)
    for _ in range(drops):
        pos = rnd.randrange(0, n - 400)
        amp = rnd.uniform(0.05, 0.16)
        f = rnd.uniform(1400.0, 3200.0)
        ln = rnd.randrange(90, 260)
        for i in range(ln):
            e = math.exp(-i / (ln * 0.28))
            out[pos + i] += amp * e * math.sin(2 * math.pi * f * i / SR)

    # 极慢的音量起伏（呼吸感）
    for i in range(n):
        out[i] *= 0.86 + 0.14 * math.sin(2 * math.pi * i / (n * 0.62))
    return seal_loop(out)


# ---------------------------------------------------------------- 壁炉

def make_fire(seconds=12.0):
    n = int(seconds * SR)
    rnd = random.Random(20261211)
    raw = [rnd.uniform(-1.0, 1.0) for _ in range(n)]
    # 棕噪声：积分白噪声再低通
    brown = []
    acc = 0.0
    for v in raw:
        acc = acc * 0.995 + v * 0.05
        brown.append(acc)
    base = one_pole_lp(brown, 180.0)
    out = [v * 1.6 for v in base]

    # 中频火焰嘶嘶
    mid = one_pole_lp(one_pole_hp(raw, 400.0), 1600.0)
    for i in range(n):
        out[i] += mid[i] * 0.16

    # 爆裂：短促脉冲
    for _ in range(int(seconds * 6)):
        pos = rnd.randrange(0, n - 300)
        amp = rnd.uniform(0.12, 0.42)
        ln = rnd.randrange(40, 180)
        for i in range(ln):
            e = math.exp(-i / (ln * 0.18))
            out[pos + i] += amp * e * rnd.uniform(-1.0, 1.0)

    for i in range(n):
        out[i] *= 0.88 + 0.12 * math.sin(2 * math.pi * i / (n * 0.45) + 1.1)
    return seal_loop(out)


# ---------------------------------------------------------------- 暖音乐床

def make_warm_music(seconds=16.0, bpm=60.0):
    """D 大调 4 和弦循环：Dmaj9 → Bm7 → Gmaj9 → A7sus4，慢速铺底 + 泛音旋律。"""
    n = int(seconds * SR)
    out = [0.0] * n

    # 和弦（MIDI 音高）
    chords = [
        [50, 57, 62, 64, 66],   # Dmaj9  D3 A3 D4 E4 F#4
        [47, 54, 57, 62, 64],   # Bm7    B2 F#3 A3 D4 E4
        [43, 50, 55, 59, 62],   # Gmaj9  G2 D3 G3 B3 D4
        [45, 52, 57, 62, 64],   # A7sus4 A2 E3 A3 D4 E4
    ]
    bar = seconds / len(chords)

    def hz(m):
        return 440.0 * (2.0 ** ((m - 69) / 12.0))

    for ci, chord in enumerate(chords):
        t0 = ci * bar
        t1 = t0 + bar
        i0 = int(t0 * SR)
        i1 = min(n, int(t1 * SR))
        for m in chord:
            f = hz(m)
            # 每个音 3 个泛音，慢起慢落
            for harm, amp in ((1, 1.0), (2, 0.28), (3, 0.12)):
                fh = f * harm
                if fh > SR * 0.45:
                    continue
                w = 2 * math.pi * fh / SR
                for i in range(i0, i1):
                    p = (i - i0) / float(max(1, i1 - i0))
                    # 平滑钟形包络，相邻和弦交界处用等增益淡化
                    env = math.sin(math.pi * p) ** 1.4
                    out[i] += amp * 0.055 * env * math.sin(w * i + harm * 0.7)

    # 泛音旋律：每小节 3 个音，随机但确定
    rnd = random.Random(20261212)
    for ci in range(len(chords)):
        base = chords[ci][2] + 12
        for k in range(3):
            m = base + rnd.choice([0, 2, 4, 7, 9])
            f = hz(m)
            t0 = ci * bar + (k / 3.0) * bar
            i0 = int(t0 * SR)
            ln = int(bar * 0.55 * SR)
            for i in range(ln):
                if i0 + i >= n:
                    break
                e = math.exp(-i / (ln * 0.34))
                a = 0.085 * e
                out[i0 + i] += a * math.sin(2 * math.pi * f * i / SR)
                out[i0 + i] += a * 0.3 * math.sin(2 * math.pi * f * 2 * i / SR)

    # 极轻混响（多抽头延迟）
    wet = list(out)
    for ms, g in ((37, 0.24), (71, 0.17), (113, 0.12), (167, 0.08)):
        d = int(ms * SR / 1000)
        for i in range(d, n):
            wet[i] += out[i - d] * g
    return seal_loop(wet, fade_s=1.2)


# ---------------------------------------------------------------- 音效

def make_page():
    n = int(0.30 * SR)
    rnd = random.Random(20261213)
    raw = [rnd.uniform(-1.0, 1.0) for _ in range(n)]
    x = one_pole_hp(raw, 1200.0)
    x = one_pole_lp(x, 6500.0)
    out = []
    for i in range(n):
        p = i / float(n)
        # 两段起伏：翻起的擦声 + 落下的轻拍
        e1 = math.exp(-((p - 0.18) ** 2) / 0.012)
        e2 = math.exp(-((p - 0.62) ** 2) / 0.030) * 0.75
        out.append(x[i] * (e1 + e2))
    # 2ms 淡入 / 10ms 淡出
    fi = int(0.002 * SR)
    fo = int(0.010 * SR)
    for i in range(fi):
        out[i] *= i / float(fi)
    for i in range(fo):
        out[n - 1 - i] *= i / float(fo)
    return out


def make_bell():
    n = int(1.1 * SR)
    out = [0.0] * n
    # D6 基音 + 非谐泛音（钟的典型结构）
    base = 1174.66
    partials = ((1.0, 1.0, 0.85), (2.0, 0.42, 0.55), (2.76, 0.26, 0.38),
                (4.07, 0.14, 0.26), (5.43, 0.08, 0.18))
    for ratio, amp, decay in partials:
        f = base * ratio
        if f > SR * 0.45:
            continue
        for i in range(n):
            e = math.exp(-i / (n * decay))
            out[i] += amp * e * math.sin(2 * math.pi * f * i / SR)
    # 轻混响
    wet = list(out)
    for ms, g in ((23, 0.22), (41, 0.15), (67, 0.10)):
        d = int(ms * SR / 1000)
        for i in range(d, n):
            wet[i] += out[i - d] * g
    fo = int(0.010 * SR)
    for i in range(fo):
        wet[n - 1 - i] *= i / float(fo)
    return wet


# ---------------------------------------------------------------- 入口

def main():
    print('[gen] 目标目录:', HERE)
    write_wav('amb-rain.wav', make_rain())
    write_wav('amb-fire.wav', make_fire())
    write_wav('mus-warm.wav', make_warm_music())
    write_wav('sfx-page.wav', make_page())
    write_wav('sfx-bell.wav', make_bell())
    print('[done] 5 个新素材已生成')


if __name__ == '__main__':
    main()
