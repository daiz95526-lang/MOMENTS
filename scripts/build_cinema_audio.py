#!/usr/bin/env python3
"""
MOMENTS. 此刻 — Original CC0 Cinema Soundtracks Generator (Phase 08.3)

Synthesizes three warm, cinematic instrumental ambient pieces (100% original
programmatic compositions dedicated to the Public Domain under CC0 1.0):
  1. urban-light.wav      (96 BPM · 40.00s · 16 bars · Urban Light / 城市光影)
  2. into-nature.wav      (64 BPM · 45.00s · 12 bars · Into Nature / 山野之间)
  3. everyday-moments.wav (78 BPM · 49.23s · 16 bars · Everyday Moments / 如常岁月)

Uses warm additive felt-piano synthesis, soft harmonic pad swells, gentle
low-pass warmth, multi-tap stereo room ambiance, and seamless loop boundaries.
Also outputs verifiable bar/phrase beat-marker timestamps (`manifest.json`).
"""

from __future__ import annotations

import json
import math
import os
import wave
from pathlib import Path
import numpy as np

SAMPLE_RATE = 22050  # Clean warm top-end (up to 11 kHz) with compact file size (~3.5 MB stereo)
OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "audio" / "cinema"


def midi_to_freq(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def one_pole_lowpass(signal: np.ndarray, cutoff_hz: float, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Gentle warmth filter to remove digital harshness."""
    rc = 1.0 / (2.0 * math.pi * cutoff_hz)
    dt = 1.0 / sr
    alpha = dt / (rc + dt)
    out = np.empty_like(signal)
    y = 0.0
    for i in range(len(signal)):
        y = y + alpha * (signal[i] - y)
        out[i] = y
    return out


def smooth_lowpass_fast(signal: np.ndarray, taps: int = 7) -> np.ndarray:
    """Fast vectorized warm low-pass kernel (Gaussian-like)."""
    if taps <= 1:
        return signal
    x = np.linspace(-2.0, 2.0, taps)
    kernel = np.exp(-0.5 * x * x)
    kernel /= kernel.sum()
    return np.convolve(signal, kernel, mode="same")


def synth_felt_piano_note(
    freq: float,
    dur_s: float,
    velocity: float = 0.7,
    bright: float = 0.45,
    sr: int = SAMPLE_RATE,
) -> np.ndarray:
    """Warm felt-piano voice with soft hammer attack & natural harmonic decay."""
    n = int(dur_s * sr)
    if n <= 0:
        return np.zeros(0, dtype=np.float32)
    t = np.arange(n, dtype=np.float64) / sr

    # Soft hammer attack + exponential natural decay
    attack_s = 0.018 + (1.0 - bright) * 0.015
    env_attack = np.minimum(1.0, t / attack_s) ** 1.3
    decay_rate = 1.15 + (freq / 650.0) * 0.65
    env_decay = np.exp(-decay_rate * t)
    # Gentle tail fade so note ends cleanly
    fade_n = min(n, int(0.12 * sr))
    tail = np.ones(n, dtype=np.float64)
    if fade_n > 0:
        tail[-fade_n:] = np.linspace(1.0, 0.0, fade_n)

    # Harmonics roll off faster at higher partials (felt damper effect)
    wave_sig = np.zeros(n, dtype=np.float64)
    partials = [
        (1.0, 1.0, 1.0),
        (2.0, 0.34 * (0.6 + bright * 0.5), 1.55),
        (3.0, 0.14 * bright, 2.2),
        (4.0, 0.055 * bright, 3.0),
        (5.0, 0.02 * bright, 3.8),
    ]
    for mult, amp, p_decay in partials:
        if freq * mult >= sr * 0.44:
            continue
        # Subtle piano inharmonicity warmth
        inharm = 1.0 + 0.00018 * (mult * mult)
        wave_sig += amp * np.sin(2.0 * math.pi * freq * mult * inharm * t) * np.exp(-p_decay * 0.55 * t)

    # Soft woody felt thump at onset
    thump = 0.06 * np.sin(2.0 * math.pi * (freq * 0.5) * t) * np.exp(-26.0 * t)
    out = (wave_sig + thump) * env_attack * env_decay * tail * velocity
    return out.astype(np.float32)


def synth_warm_pad(
    freqs: list[float],
    dur_s: float,
    gain: float = 0.14,
    sr: int = SAMPLE_RATE,
) -> tuple[np.ndarray, np.ndarray]:
    """Lush detuned stereo pad chord with slow breathing swell."""
    n = int(dur_s * sr)
    t = np.arange(n, dtype=np.float64) / sr
    # Smooth half-sine-like swell envelope
    attack = np.minimum(1.0, t / max(0.6, dur_s * 0.28))
    release = np.minimum(1.0, (dur_s - t) / max(0.8, dur_s * 0.32))
    env = (0.5 - 0.5 * np.cos(math.pi * attack)) * (0.5 - 0.5 * np.cos(math.pi * np.clip(release, 0.0, 1.0)))

    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)
    norm = gain / max(1.0, math.sqrt(len(freqs)))
    for idx, f in enumerate(freqs):
        detune = 1.0018 if idx % 2 == 0 else 0.9982
        lfo = 1.0 + 0.04 * np.sin(2.0 * math.pi * (0.18 + idx * 0.05) * t + idx)
        s1 = np.sin(2.0 * math.pi * f * t) + 0.18 * np.sin(2.0 * math.pi * f * 2.0 * t)
        s2 = np.sin(2.0 * math.pi * f * detune * t + 0.7) + 0.14 * np.sin(2.0 * math.pi * f * detune * 2.0 * t)
        left += (s1 * 0.65 + s2 * 0.35) * lfo * norm
        right += (s2 * 0.65 + s1 * 0.35) * lfo * norm

    return (left * env).astype(np.float32), (right * env).astype(np.float32)


def synth_rhodes_pulse(
    freq: float,
    dur_s: float,
    velocity: float = 0.5,
    sr: int = SAMPLE_RATE,
) -> np.ndarray:
    """Bell-warm electric piano tine for Urban Light."""
    n = int(dur_s * sr)
    t = np.arange(n, dtype=np.float64) / sr
    attack = np.minimum(1.0, t / 0.012)
    env = attack * np.exp(-1.75 * t)
    tine = 0.22 * np.sin(2.0 * math.pi * freq * 3.0 * t) * np.exp(-9.5 * t)
    body = np.sin(2.0 * math.pi * freq * t) + 0.25 * np.sin(2.0 * math.pi * freq * 2.0 * t) * np.exp(-3.2 * t)
    tremolo = 1.0 + 0.07 * np.sin(2.0 * math.pi * 3.2 * t)
    fade_n = min(n, int(0.08 * sr))
    tail = np.ones(n, dtype=np.float64)
    if fade_n > 0:
        tail[-fade_n:] = np.linspace(1.0, 0.0, fade_n)
    return ((body + tine) * env * tremolo * tail * velocity).astype(np.float32)


def add_note_stereo(
    buf_l: np.ndarray,
    buf_r: np.ndarray,
    start_s: float,
    mono: np.ndarray,
    pan: float = 0.0,
    sr: int = SAMPLE_RATE,
) -> None:
    """Mix mono voice into stereo buffer with constant-power pan (-1..1), wrapping seamlessly."""
    idx = int(round(start_s * sr))
    n = len(mono)
    total = len(buf_l)
    angle = (pan + 1.0) * math.pi * 0.25
    gl = math.cos(angle)
    gr = math.sin(angle)

    if idx < 0:
        return
    end = idx + n
    if end <= total:
        buf_l[idx:end] += mono * gl
        buf_r[idx:end] += mono * gr
    else:
        first = total - idx
        if first > 0:
            buf_l[idx:total] += mono[:first] * gl
            buf_r[idx:total] += mono[:first] * gr
        rem = n - first
        if rem > 0:
            rem_clamped = min(rem, total)
            buf_l[:rem_clamped] += mono[first : first + rem_clamped] * gl
            buf_r[:rem_clamped] += mono[first : first + rem_clamped] * gr


def add_stereo_block(
    buf_l: np.ndarray,
    buf_r: np.ndarray,
    start_s: float,
    seg_l: np.ndarray,
    seg_r: np.ndarray,
    sr: int = SAMPLE_RATE,
) -> None:
    idx = int(round(start_s * sr))
    n = len(seg_l)
    total = len(buf_l)
    end = idx + n
    if end <= total:
        buf_l[idx:end] += seg_l
        buf_r[idx:end] += seg_r
    else:
        first = total - idx
        if first > 0:
            buf_l[idx:total] += seg_l[:first]
            buf_r[idx:total] += seg_r[:first]
        rem = min(n - first, total)
        if rem > 0:
            buf_l[:rem] += seg_l[first : first + rem]
            buf_r[:rem] += seg_r[first : first + rem]


def apply_cinema_reverb(left: np.ndarray, right: np.ndarray, wet: float = 0.28) -> tuple[np.ndarray, np.ndarray]:
    """Circular multi-tap stereo studio ambiance (wraps cleanly for seamless looping)."""
    taps = [
        (0.037, 0.34, 0.14),
        (0.071, 0.15, 0.31),
        (0.119, 0.24, 0.18),
        (0.173, 0.16, 0.22),
        (0.241, 0.18, 0.14),
        (0.337, 0.12, 0.15),
        (0.461, 0.09, 0.08),
    ]
    rev_l = np.zeros_like(left)
    rev_r = np.zeros_like(right)
    for delay_s, gl, gr in taps:
        shift = int(delay_s * SAMPLE_RATE)
        rev_l += np.roll(left, shift) * gl + np.roll(right, shift) * (gr * 0.45)
        rev_r += np.roll(right, shift) * gr + np.roll(left, shift) * (gl * 0.45)

    # Warm the reverb tail so high frequencies stay velvet-smooth
    rev_l = smooth_lowpass_fast(rev_l, taps=9)
    rev_r = smooth_lowpass_fast(rev_r, taps=9)
    out_l = left * (1.0 - wet * 0.35) + rev_l * wet
    out_r = right * (1.0 - wet * 0.35) + rev_r * wet
    return out_l, out_r


def master_and_write_wav(path: Path, left: np.ndarray, right: np.ndarray) -> int:
    """Warm mastering: gentle lowpass, soft tanh saturation, -2.5 dBFS peak norm, 16-bit stereo WAV."""
    left = smooth_lowpass_fast(left, taps=5)
    right = smooth_lowpass_fast(right, taps=5)

    # Soft analog-style saturation
    left = np.tanh(left * 1.12)
    right = np.tanh(right * 1.12)

    peak = float(max(np.max(np.abs(left)), np.max(np.abs(right)), 1e-6))
    target_peak = 0.74  # ~ -2.6 dBFS, warm & comfortable listening level
    scale = target_peak / peak
    left = np.clip(left * scale, -1.0, 1.0)
    right = np.clip(right * scale, -1.0, 1.0)

    # Tiny 12ms boundary micro-fade to guarantee zero click on start/loop
    edge = int(0.012 * SAMPLE_RATE)
    ramp = np.linspace(0.0, 1.0, edge, dtype=np.float32)
    left[:edge] *= ramp
    right[:edge] *= ramp
    left[-edge:] *= ramp[::-1]
    right[-edge:] *= ramp[::-1]

    interleaved = np.empty(len(left) * 2, dtype=np.int16)
    interleaved[0::2] = (left * 32767.0).astype(np.int16)
    interleaved[1::2] = (right * 32767.0).astype(np.int16)

    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(interleaved.tobytes())

    return path.stat().st_size


def compose_urban_light() -> dict:
    """Urban Light · 城市光影 (Fallback) — 108 BPM, 18 bars (40.0s), sleek pulsing twilight Rhodes."""
    bpm = 108.0
    beat_s = 60.0 / bpm
    bar_s = beat_s * 4.0
    bars = 18
    total_s = bars * bar_s  # 40.0s
    n = int(round(total_s * SAMPLE_RATE))
    left = np.zeros(n, dtype=np.float32)
    right = np.zeros(n, dtype=np.float32)

    # Dm9 -> Bbmaj7 -> Gm9 -> A7sus4 (repeated with evolving upper melody)
    progression = [
        ([50, 57, 60, 64], 38),  # Dm9
        ([46, 53, 57, 62], 34),  # Bbmaj7
        ([43, 50, 53, 57], 31),  # Gm9
        ([45, 52, 55, 62], 33),  # A7sus4
    ]
    melody_phrases = [
        [(0.0, 74, 0.34), (1.5, 72, 0.28), (2.5, 69, 0.32), (3.5, 67, 0.24)],
        [(0.0, 69, 0.35), (1.0, 72, 0.28), (2.5, 74, 0.34), (3.5, 77, 0.26)],
        [(0.0, 76, 0.34), (1.5, 74, 0.28), (2.5, 72, 0.30), (3.25, 69, 0.24)],
        [(0.0, 69, 0.34), (1.5, 72, 0.28), (2.5, 74, 0.32), (3.5, 76, 0.25)],
    ]

    for bar in range(bars):
        chord_notes, bass_midi = progression[bar % 4]
        t0 = bar * bar_s
        section_energy = 0.82 if bar < 4 else (1.0 if bar < 12 else 0.88)

        # Warm stereo pad bed per 2 bars
        if bar % 2 == 0:
            pl, pr = synth_warm_pad([midi_to_freq(m) for m in chord_notes], bar_s * 2.15, gain=0.14 * section_energy)
            add_stereo_block(left, right, t0, pl, pr)

        # Deep warm bass anchor on beat 1 & gentle echo on beat 3.5
        bass1 = synth_felt_piano_note(midi_to_freq(bass_midi), beat_s * 3.0, velocity=0.46 * section_energy, bright=0.18)
        add_note_stereo(left, right, t0, bass1, pan=-0.08)
        bass2 = synth_felt_piano_note(midi_to_freq(bass_midi + 12), beat_s * 1.4, velocity=0.22 * section_energy, bright=0.22)
        add_note_stereo(left, right, t0 + beat_s * 2.5, bass2, pan=0.08)

        # Rhodes rhythmic chords on beats 1 and 2.5
        for beat_off, vel in [(0.0, 0.34), (1.5, 0.22), (2.5, 0.28)]:
            for idx, m in enumerate(chord_notes):
                note = synth_rhodes_pulse(midi_to_freq(m + 12), beat_s * 2.1, velocity=vel * section_energy * 0.45)
                add_note_stereo(left, right, t0 + beat_off * beat_s + idx * 0.014, note, pan=-0.3 + idx * 0.2)

        # City-light melodic motif from bar 4 onward
        if bar >= 2:
            phrase = melody_phrases[bar % 4]
            for beat_off, m, vel in phrase:
                octave_shift = 12 if (bar >= 8 and bar < 12 and beat_off == 2.5) else 0
                voice = synth_rhodes_pulse(midi_to_freq(m + octave_shift), beat_s * 2.4, velocity=vel * section_energy * 0.72)
                add_note_stereo(left, right, t0 + beat_off * beat_s, voice, pan=0.28 if bar % 2 == 0 else -0.24)

    left, right = apply_cinema_reverb(left, right, wet=0.27)
    out_file = OUT_DIR / "urban-light.wav"
    byte_size = master_and_write_wav(out_file, left, right)
    beat_markers = [int(round(i * bar_s * 1000)) for i in range(bars + 1)]
    return {
        "id": "builtin-urban-light",
        "title": "霓虹微光 · Urban Light",
        "artist": "MOMENTS Original (CC0)",
        "themeHint": "urban_light",
        "src": "/audio/cinema/urban-light.wav",
        "durationMs": int(round(total_s * 1000)),
        "bpm": bpm,
        "beatMarkersMs": beat_markers,
        "byteSize": byte_size,
        "license": "CC0 1.0 Universal (MOMENTS Original Synthesis)",
    }


def compose_into_nature() -> dict:
    """Into Nature · 山野之间 (Fallback) — 62 BPM, 12 bars (46.45s), airy felt piano & mountain pads."""
    bpm = 62.0
    beat_s = 60.0 / bpm
    bar_s = beat_s * 4.0
    bars = 12
    total_s = bars * bar_s
    n = int(round(total_s * SAMPLE_RATE))
    left = np.zeros(n, dtype=np.float32)
    right = np.zeros(n, dtype=np.float32)

    # Fmaj9 -> Dm9 -> Bbmaj9 -> C6sus4 (wide open fifths & ninths)
    progression = [
        ([53, 60, 64, 67], 41, [65, 69, 72, 76, 72, 69]),
        ([50, 57, 60, 64], 38, [62, 65, 69, 72, 69, 65]),
        ([46, 53, 57, 60], 34, [62, 65, 69, 74, 72, 69]),
        ([48, 55, 57, 62], 36, [64, 67, 72, 74, 72, 67]),
    ]

    for bar in range(bars):
        pad_midis, bass_midi, arp = progression[bar % 4]
        t0 = bar * bar_s
        swell = 0.85 if bar < 4 else (1.05 if bar < 8 else 0.9)

        # Sweeping organic string/pad harmony
        pl, pr = synth_warm_pad([midi_to_freq(m) for m in pad_midis], bar_s * 1.35, gain=0.19 * swell)
        add_stereo_block(left, right, t0, pl, pr)

        # Deep warm bass note
        bass = synth_felt_piano_note(midi_to_freq(bass_midi), bar_s * 1.15, velocity=0.45 * swell, bright=0.16)
        add_note_stereo(left, right, t0, bass, pan=0.0)

        # Unhurried felt-piano arpeggio (breathing rubato feel)
        step_beats = [0.0, 0.75, 1.5, 2.25, 3.0, 3.5]
        for idx, (b_off, m) in enumerate(zip(step_beats, arp)):
            vel = (0.36 if idx % 3 == 0 else 0.25) * swell
            note = synth_felt_piano_note(midi_to_freq(m), beat_s * 3.1, velocity=vel, bright=0.32)
            pan = -0.35 + (idx / max(1, len(arp) - 1)) * 0.7
            add_note_stereo(left, right, t0 + b_off * beat_s, note, pan=pan)

        # Distant high alpine bell harmonic on bar accents
        if bar >= 4:
            high_m = arp[3] + 12
            bell = synth_felt_piano_note(midi_to_freq(high_m), beat_s * 3.6, velocity=0.18 * swell, bright=0.42)
            add_note_stereo(left, right, t0 + beat_s * 2.0, bell, pan=0.22 if bar % 2 == 0 else -0.22)

    left, right = apply_cinema_reverb(left, right, wet=0.36)
    out_file = OUT_DIR / "into-nature.wav"
    byte_size = master_and_write_wav(out_file, left, right)
    beat_markers = [int(round(i * bar_s * 1000)) for i in range(bars + 1)]
    return {
        "id": "builtin-into-nature",
        "title": "山风与云 · Into Nature",
        "artist": "MOMENTS Original (CC0)",
        "themeHint": "into_nature",
        "src": "/audio/cinema/into-nature.wav",
        "durationMs": int(round(total_s * 1000)),
        "bpm": bpm,
        "beatMarkersMs": beat_markers,
        "byteSize": byte_size,
        "license": "CC0 1.0 Universal (MOMENTS Original Synthesis)",
    }


def compose_everyday_moments() -> dict:
    """Everyday Moments · 如常岁月 (Fallback) — 82 BPM, 16 bars (46.83s), tender felt piano & warmth."""
    bpm = 82.0
    beat_s = 60.0 / bpm
    bar_s = beat_s * 4.0
    bars = 16
    total_s = bars * bar_s
    n = int(round(total_s * SAMPLE_RATE))
    left = np.zeros(n, dtype=np.float32)
    right = np.zeros(n, dtype=np.float32)

    # Cmaj9 -> Am9 -> Fmaj7 -> G6 (warm, intimate cinematic ballad)
    progression = [
        ([48, 55, 59, 62], 36, [64, 67, 71, 74]),
        ([45, 52, 55, 59], 33, [64, 67, 72, 71]),
        ([41, 48, 52, 57], 41, [60, 64, 69, 67]),
        ([43, 50, 55, 59], 43, [62, 67, 71, 69]),
    ]
    melodies = [
        [(0.0, 76, 0.38), (1.5, 74, 0.30), (2.5, 72, 0.34)],
        [(0.0, 71, 0.35), (1.0, 72, 0.30), (2.0, 76, 0.36), (3.25, 74, 0.25)],
        [(0.0, 72, 0.36), (1.5, 69, 0.30), (2.5, 67, 0.32)],
        [(0.0, 69, 0.35), (1.5, 71, 0.30), (2.5, 74, 0.35)],
    ]

    for bar in range(bars):
        pad_midis, bass_midi, broken = progression[bar % 4]
        t0 = bar * bar_s
        warmth_gain = 0.85 if bar < 4 else (1.02 if bar < 12 else 0.88)

        # Gentle pad underneath every 2 bars
        if bar % 2 == 0:
            pl, pr = synth_warm_pad([midi_to_freq(m) for m in pad_midis], bar_s * 2.1, gain=0.14 * warmth_gain)
            add_stereo_block(left, right, t0, pl, pr)

        # Soft piano left-hand broken chord accompaniment
        lh_pattern = [(0.0, bass_midi, 0.42), (1.0, pad_midis[1], 0.24), (2.0, pad_midis[2], 0.26), (3.0, pad_midis[1], 0.20)]
        for b_off, m, vel in lh_pattern:
            note = synth_felt_piano_note(midi_to_freq(m), beat_s * 2.8, velocity=vel * warmth_gain, bright=0.28)
            add_note_stereo(left, right, t0 + b_off * beat_s, note, pan=-0.22)

        # Right-hand gentle harmonic shimmer
        for i, m in enumerate(broken):
            b_off = i * 1.0 + 0.5
            if b_off < 4.0:
                note = synth_felt_piano_note(midi_to_freq(m), beat_s * 2.4, velocity=0.22 * warmth_gain, bright=0.38)
                add_note_stereo(left, right, t0 + b_off * beat_s, note, pan=0.18)

        # Lyrical melody line
        if bar >= 2:
            for b_off, m, vel in melodies[bar % 4]:
                voice = synth_felt_piano_note(midi_to_freq(m), beat_s * 3.0, velocity=vel * warmth_gain * 0.82, bright=0.45)
                add_note_stereo(left, right, t0 + b_off * beat_s, voice, pan=0.12)

    left, right = apply_cinema_reverb(left, right, wet=0.31)
    out_file = OUT_DIR / "everyday-moments.wav"
    byte_size = master_and_write_wav(out_file, left, right)
    beat_markers = [int(round(i * bar_s * 1000)) for i in range(bars + 1)]
    return {
        "id": "builtin-everyday-moments",
        "title": "日落与微风 · Everyday Moments",
        "artist": "MOMENTS Original (CC0)",
        "themeHint": "everyday_moments",
        "src": "/audio/cinema/everyday-moments.wav",
        "durationMs": int(round(total_s * 1000)),
        "bpm": bpm,
        "beatMarkersMs": beat_markers,
        "byteSize": byte_size,
        "license": "CC0 1.0 Universal (MOMENTS Original Synthesis)",
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    tracks = [
        compose_urban_light(),
        compose_into_nature(),
        compose_everyday_moments(),
    ]
    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps({"tracks": tracks}, ensure_ascii=False, indent=2), encoding="utf-8")
    for tr in tracks:
        print(
            f"Generated {tr['src']} | {tr['durationMs']/1000:.2f}s | "
            f"{tr['bpm']} BPM | {len(tr['beatMarkersMs'])} markers | "
            f"{tr['byteSize']/1024/1024:.2f} MB"
        )


if __name__ == "__main__":
    main()
