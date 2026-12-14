"""Generate optimized WOFF2 local font stylesheets & core Noto Serif SC 500 WOFF2 subset (SIL OFL 1.1).

Phase 09.1-B OPT-4B upgrades:
1. Converts Noto Serif SC 500 core subset AND all CJK/Latin fallback slices from WOFF1 -> WOFF2
   using fontTools + Node.js built-in Brotli (BROTLI_MODE_FONT), verifying 100% cmap glyph parity
   on every converted file.
2. Expands core Noto Serif SC 500 subset to cover all site UI & flagship serif headings in a
   single compact WOFF2 file (~45-70 KB, 1 request instead of 9 WOFF1 slices ~410 KB).
3. Splits font CSS into:
   - `src/styles/fonts-core.css` (tiny render-critical CSS: Inter Variable + Noto Serif SC Core WOFF2
     + metric-matched fallback @font-face descriptors to eliminate CLS).
   - `src/styles/fonts-extended.css` (loaded asynchronously without blocking FCP/LCP: Noto Sans SC
     Variable WOFF2 slices + Noto Serif SC WOFF2 fallback slices for dynamic archive text).
4. Preserves formal font families, weights, and typography 100% intact under SIL OFL 1.1.

Usage: python scripts/build_fonts.py
"""
import io
import json
import os
import re
import subprocess
import sys
import types
from fontTools.merge import Merger
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "src")
OUT_FONT_DIR = os.path.join(SRC_DIR, "styles", "fonts")
OUT_SERIF_WOFF2_DIR = os.path.join(OUT_FONT_DIR, "serif-500-woff2")
OUT_CORE_CSS = os.path.join(SRC_DIR, "styles", "fonts-core.css")
OUT_EXT_CSS = os.path.join(SRC_DIR, "styles", "fonts-extended.css")
OUT_COMPAT_CSS = os.path.join(SRC_DIR, "styles", "fonts.css")
SERIF_PKG = os.path.join(ROOT, "node_modules", "@fontsource", "noto-serif-sc")
SANS_PKG = os.path.join(ROOT, "node_modules", "@fontsource-variable", "noto-sans-sc")
INTER_PKG = os.path.join(ROOT, "node_modules", "@fontsource-variable", "inter")


def install_brotli_backend():
    """Use native Python brotli if present, otherwise bridge cleanly to Node.js built-in zlib Brotli."""
    try:
        import brotli  # noqa: F401
        return "python-brotli"
    except ImportError:
        pass

    node_compress_js = (
        "const z=require('zlib'),fs=require('fs');"
        "const mode=Number(process.argv[1]||0),q=Number(process.argv[2]||11),lg=Number(process.argv[3]||22);"
        "const b=fs.readFileSync(0);"
        "process.stdout.write(z.brotliCompressSync(b,{params:{"
        "[z.constants.BROTLI_PARAM_MODE]:mode,"
        "[z.constants.BROTLI_PARAM_QUALITY]:q,"
        "[z.constants.BROTLI_PARAM_LGWIN]:lg"
        "}}));"
    )
    node_decompress_js = (
        "const z=require('zlib'),fs=require('fs');"
        "const b=fs.readFileSync(0);"
        "process.stdout.write(z.brotliDecompressSync(b));"
    )

    class _NodeBrotli(types.ModuleType):
        MODE_GENERIC = 0
        MODE_TEXT = 1
        MODE_FONT = 2

        @staticmethod
        def compress(data, mode=0, quality=11, lgwin=22, **_kwargs):
            return subprocess.check_output(
                ["node", "-e", node_compress_js, str(mode), str(quality), str(lgwin)],
                input=data,
            )

        @staticmethod
        def decompress(data):
            return subprocess.check_output(["node", "-e", node_decompress_js], input=data)

    sys.modules["brotli"] = _NodeBrotli("brotli")
    return "node-zlib-brotli"


def collect_project_chars() -> set[int]:
    """Collect Chinese/Latin/punctuation characters rendered in front-stage --font-serif headings & titles."""
    chars: set[str] = set(
        "生活，仍在继续。最近的记忆重新发现过去"
        "香港之旅澳门漫步嵩山徒步日常随拍广州夜色云上旅途杭州西湖"
        "未找到该记忆事件探索此刻时光足迹回忆首页私人电影收藏馆放映厅"
        "光圈序章摄影艺术馆人生坐标长卷三维地理空间光色灯箱景深走廊"
        "精选展厅全部作品主题展墙城市光影山野之间如常岁月记忆详情"
        "暂未标注开启配乐重映本片亮灯返回查看这组记忆"
        "MOMENTS.0123456789/·–—「」（）：、，。！？…《》"
    )
    # Scan only front-stage pages & sample titles where --font-serif is actually used (exclude Studio sans-serif UI)
    cjk_re = re.compile(r"[\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]")
    front_files = [
        os.path.join(SRC_DIR, "pages", "HomePage.tsx"),
        os.path.join(SRC_DIR, "pages", "MemoriesPage.tsx"),
        os.path.join(SRC_DIR, "pages", "MemoryDetailPage.tsx"),
        os.path.join(SRC_DIR, "pages", "ExplorePage.tsx"),
        os.path.join(SRC_DIR, "pages", "TimelinePage.tsx"),
        os.path.join(SRC_DIR, "pages", "PlacesPage.tsx"),
        os.path.join(SRC_DIR, "components", "nav", "TopNav.tsx"),
        os.path.join(SRC_DIR, "data", "events.ts"),
    ]
    for fp in front_files:
        if not os.path.exists(fp):
            continue
        text = open(fp, encoding="utf-8", errors="ignore").read()
        # Extract quoted strings (titles/headings) rather than comments
        for m in re.findall(r"['\"`>]([^'\"`<]{1,60})['\"`<]", text):
            chars.update(cjk_re.findall(m))
    return {ord(c) for c in chars if ord(c) >= 0x20}


def parse_unicode_range(ur: str) -> set[int]:
    cps: set[int] = set()
    for part in ur.split(","):
        part = part.strip().upper().removeprefix("U+")
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            cps.update(range(int(a, 16), int(b, 16) + 1))
        else:
            cps.add(int(part, 16))
    return cps


def is_cjk_or_latin_range(cps: set[int]) -> bool:
    """Keep all Latin, Punctuation, Symbols, and CJK Unified Ideographs; drop pure Hangul/PUA/Cyrillic/Vietnamese."""
    if not cps:
        return False
    for cp in cps:
        if (
            0x0020 <= cp <= 0x024F  # Basic Latin & Latin-1/Extended
            or 0x2000 <= cp <= 0x206F  # General Punctuation
            or 0x3000 <= cp <= 0x303F  # CJK Symbols & Punctuation
            or 0x3400 <= cp <= 0x4DBF  # CJK Extension A
            or 0x4E00 <= cp <= 0x9FFF  # CJK Unified Ideographs
            or 0xFF00 <= cp <= 0xFFEF  # Fullwidth ASCII & Punctuation
        ):
            return True
    return False


def format_unicode_ranges(cps: set[int]) -> str:
    sorted_cps = sorted(cps)
    ranges: list[str] = []
    start = prev = sorted_cps[0]
    for cp in sorted_cps[1:]:
        if cp == prev + 1:
            prev = cp
        else:
            ranges.append(f"U+{start:X}-{prev:X}" if start != prev else f"U+{start:X}")
            start = prev = cp
    ranges.append(f"U+{start:X}-{prev:X}" if start != prev else f"U+{start:X}")
    return ",".join(ranges)


def extract_metric_overrides(font_path: str) -> dict[str, str]:
    font = TTFont(font_path)
    upm = font["head"].unitsPerEm
    ascent = font["hhea"].ascent
    descent = abs(font["hhea"].descent)
    line_gap = font["hhea"].lineGap
    font.close()
    return {
        "ascent": f"{(ascent / upm) * 100:.2f}%",
        "descent": f"{(descent / upm) * 100:.2f}%",
        "lineGap": f"{(line_gap / upm) * 100:.2f}%",
    }


def main():
    backend = install_brotli_backend()
    os.makedirs(OUT_FONT_DIR, exist_ok=True)
    os.makedirs(OUT_SERIF_WOFF2_DIR, exist_ok=True)

    # Remove legacy WOFF1 core file if present
    legacy_core = os.path.join(OUT_FONT_DIR, "noto-serif-sc-500-core.woff")
    if os.path.exists(legacy_core):
        os.remove(legacy_core)

    needed_cps = collect_project_chars()

    serif_500_css = open(os.path.join(SERIF_PKG, "500.css"), encoding="utf-8").read()
    blocks = re.findall(r"@font-face\s*\{[^}]+\}", serif_500_css)

    matching_woffs: list[str] = []
    fallback_blocks: list[str] = []
    total_woff1_bytes = 0
    total_woff2_bytes = 0
    converted_slices = 0
    verified_glyphs_total = 0

    for blk in blocks:
        m_file = re.search(r"url\(\./files/([^)]+\.woff)\)", blk)
        m_ur = re.search(r"unicode-range:\s*([^;]+);", blk)
        if not m_file or not m_ur:
            continue
        woff_name = m_file.group(1)
        woff_path = os.path.join(SERIF_PKG, "files", woff_name)
        if not os.path.exists(woff_path):
            continue
        ur_str = m_ur.group(1).strip()
        ur_cps = parse_unicode_range(ur_str)

        if not is_cjk_or_latin_range(ur_cps):
            continue

        if ur_cps & needed_cps:
            matching_woffs.append(woff_path)

        # Convert WOFF1 slice -> WOFF2 with full glyph integrity check
        woff2_name = woff_name.replace(".woff", ".woff2")
        woff2_path = os.path.join(OUT_SERIF_WOFF2_DIR, woff2_name)
        orig_bytes = os.path.getsize(woff_path)
        total_woff1_bytes += orig_bytes

        font = TTFont(woff_path)
        orig_cmap = sorted((font.getBestCmap() or {}).keys())
        font.flavor = "woff2"
        font.save(woff2_path)
        font.close()

        # Round-trip integrity verification
        check = TTFont(woff2_path)
        new_cmap = sorted((check.getBestCmap() or {}).keys())
        check.close()
        if orig_cmap != new_cmap:
            raise RuntimeError(f"Glyph integrity mismatch in {woff2_name}: {len(orig_cmap)} vs {len(new_cmap)}")

        total_woff2_bytes += os.path.getsize(woff2_path)
        converted_slices += 1
        verified_glyphs_total += len(new_cmap)

        rel_woff2 = f"./fonts/serif-500-woff2/{woff2_name}"
        fallback_blocks.append(
            f"@font-face {{\n"
            f"  font-family: 'Noto Serif SC';\n"
            f"  font-style: normal;\n"
            f"  font-display: swap;\n"
            f"  font-weight: 500;\n"
            f"  src: url('{rel_woff2}') format('woff2');\n"
            f"  unicode-range: {ur_str};\n"
            f"}}"
        )

    # Subset each matching slice to needed codepoints, merge into 1 compact WOFF2 core subset
    tmp_ttfs: list[str] = []
    covered_cps: set[int] = set()
    for idx, wp in enumerate(matching_woffs):
        font = TTFont(wp)
        cmap = font.getBestCmap() or {}
        hit = set(cmap.keys()) & needed_cps
        if not hit:
            font.close()
            continue
        covered_cps.update(hit)
        opts = Options()
        opts.layout_features = ["*"]
        opts.name_IDs = ["*"]
        subsetter = Subsetter(options=opts)
        subsetter.populate(unicodes=hit)
        subsetter.subset(font)
        font.flavor = None
        tmp_path = os.path.join(OUT_FONT_DIR, f"_tmp_{idx}.ttf")
        font.save(tmp_path)
        font.close()
        tmp_ttfs.append(tmp_path)

    core_woff2_path = os.path.join(OUT_FONT_DIR, "noto-serif-sc-500-core.woff2")
    merger = Merger()
    merged = merger.merge(tmp_ttfs)
    merged.flavor = "woff2"
    merged.save(core_woff2_path)
    merged.close()

    for tp in tmp_ttfs:
        os.remove(tp)

    # Verify core WOFF2 integrity
    core_check = TTFont(core_woff2_path)
    core_cmap = set((core_check.getBestCmap() or {}).keys())
    core_check.close()
    missing_core = covered_cps - core_cmap
    if missing_core:
        raise RuntimeError(f"Core WOFF2 missing {len(missing_core)} glyphs!")

    core_ur = format_unicode_ranges(covered_cps)

    # Extract authentic vertical metrics for zero-CLS fallback descriptors
    inter_latin_file = os.path.join(INTER_PKG, "files", "inter-latin-wght-normal.woff2")
    inter_metrics = extract_metric_overrides(inter_latin_file)
    serif_metrics = extract_metric_overrides(core_woff2_path)

    inter_latin_rel = "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"

    # Filter Noto Sans SC Variable to exclude non-CJK/Latin scripts (Hangul/Cyrillic/Vietnamese/PUA)
    sans_css_raw = open(os.path.join(SANS_PKG, "index.css"), encoding="utf-8").read()
    sans_blocks = re.findall(r"@font-face\s*\{[^}]+\}", sans_css_raw)
    clean_sans_blocks: list[str] = []
    skipped_sans = 0
    for blk in sans_blocks:
        m_ur = re.search(r"unicode-range:\s*([^;]+);", blk)
        if m_ur and not is_cjk_or_latin_range(parse_unicode_range(m_ur.group(1).strip())):
            skipped_sans += 1
            continue
        if "cyrillic" in blk or "vietnamese" in blk:
            skipped_sans += 1
            continue
        blk_fixed = blk.replace(
            "url(./files/",
            "url(../../node_modules/@fontsource-variable/noto-sans-sc/files/",
        )
        clean_sans_blocks.append(blk_fixed)

    # 1. Tiny render-critical CSS (Inter Variable + Noto Serif SC Core WOFF2 + metric-matched fallbacks)
    core_css = "\n\n".join([
        "/* Auto-generated by scripts/build_fonts.py — SIL OFL 1.1 local WOFF2 core font bundle */",
        f"""@font-face {{
  font-family: 'Inter Fallback';
  src: local('Segoe UI'), local('Arial'), local('Helvetica Neue');
  ascent-override: {inter_metrics['ascent']};
  descent-override: {inter_metrics['descent']};
  line-gap-override: {inter_metrics['lineGap']};
  size-adjust: 106%;
}}""",
        f"""@font-face {{
  font-family: 'Noto Serif SC Fallback';
  src: local('Songti SC'), local('STSong'), local('SimSun');
  ascent-override: {serif_metrics['ascent']};
  descent-override: {serif_metrics['descent']};
  line-gap-override: {serif_metrics['lineGap']};
  size-adjust: 100%;
}}""",
        f"""@font-face {{
  font-family: 'Inter Variable';
  font-style: normal;
  font-display: swap;
  font-weight: 100 900;
  src: url('{inter_latin_rel}') format('woff2-variations');
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}}""",
        f"""/* Noto Serif SC 500 Core WOFF2 Subset ({len(covered_cps)} glyphs in 1 compact request) */
@font-face {{
  font-family: 'Noto Serif SC';
  font-style: normal;
  font-display: swap;
  font-weight: 500;
  src: url('./fonts/noto-serif-sc-500-core.woff2') format('woff2');
  unicode-range: {core_ur};
}}""",
    ]) + "\n"

    # 2. Non-blocking extended font stylesheet (dynamic import in main.tsx)
    # Note: Per CSS Fonts Level 4 §4.2, later @font-face rules override earlier ones for overlapping codepoints,
    # so we declare fallback slices FIRST and repeat the Core WOFF2 rule LAST so core always wins!
    extended_css = "\n\n".join([
        "/* Auto-generated by scripts/build_fonts.py — SIL OFL 1.1 extended WOFF2 slices (non-blocking) */",
        "/* Noto Serif SC 500 WOFF2 fallback slices (for dynamic user archive titles) */",
        *fallback_blocks,
        f"""/* Noto Serif SC 500 Core WOFF2 Override (ensures 1-request core slice always takes precedence) */
@font-face {{
  font-family: 'Noto Serif SC';
  font-style: normal;
  font-display: swap;
  font-weight: 500;
  src: url('./fonts/noto-serif-sc-500-core.woff2') format('woff2');
  unicode-range: {core_ur};
}}""",
        "/* Noto Sans SC Variable WOFF2 slices (CJK & Latin/Punctuation) */",
        *clean_sans_blocks,
    ]) + "\n"

    compat_css = (
        "/* Auto-generated compatibility entry; main.tsx loads fonts-core.css (blocking) + fonts-extended.css (async) */\n"
        "@import './fonts-core.css';\n"
        "@import './fonts-extended.css';\n"
    )

    with open(OUT_CORE_CSS, "w", encoding="utf-8") as f:
        f.write(core_css)
    with open(OUT_EXT_CSS, "w", encoding="utf-8") as f:
        f.write(extended_css)
    with open(OUT_COMPAT_CSS, "w", encoding="utf-8") as f:
        f.write(compat_css)

    summary = {
        "brotliBackend": backend,
        "license": "SIL Open Font License 1.1",
        "coreWoff2KB": round(os.path.getsize(core_woff2_path) / 1024, 2),
        "coreGlyphCount": len(covered_cps),
        "convertedFallbackSlices": converted_slices,
        "verifiedFallbackGlyphsTotal": verified_glyphs_total,
        "fallbackWoff1TotalKB": round(total_woff1_bytes / 1024, 1),
        "fallbackWoff2TotalKB": round(total_woff2_bytes / 1024, 1),
        "woff2SavingsPct": round((1 - total_woff2_bytes / max(1, total_woff1_bytes)) * 100, 1),
        "sansSlicesKept": len(clean_sans_blocks),
        "sansSlicesPruned": skipped_sans,
        "fontsCoreCssKB": round(os.path.getsize(OUT_CORE_CSS) / 1024, 2),
        "fontsExtendedCssKB": round(os.path.getsize(OUT_EXT_CSS) / 1024, 2),
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
