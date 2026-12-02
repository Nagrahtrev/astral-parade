#!/usr/bin/env python3

from hashlib import sha256
from html import unescape
from pathlib import Path
import argparse
import re
import shutil
import tempfile
import unicodedata

import fontTools
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
SOURCE_FONT_DIR = ROOT / 'scripts/font-sources'
OUTPUT_FONT_DIR = ROOT / 'static/fonts'
PRIMARY_FONT = 'fraunces-latin-full-normal.woff2'
ITALIC_FONT = 'fraunces-latin-full-italic.woff2'
MONO_FONT = 'Iosevka-Extended.woff2'
FONTS_TO_SUBSET = [
    ('NotoSerifCJKsc-VF.ttf', 'Noto-Serif-CJK-SC-VF-subset.woff2', 'cjk'),
    ('NotoSerif-VariableFont_wdth,wght.ttf', 'Noto-Serif-VF-subset.woff2', 'fallback'),
    ('NotoSerif-Italic-VariableFont_wdth,wght.ttf', 'Noto-Serif-Italic-VF-subset.woff2', 'fallback'),
    (MONO_FONT, MONO_FONT, 'mono'),
    (ITALIC_FONT, ITALIC_FONT, 'fraunces-italic'),
]
PROSE_FACES = [
    (PRIMARY_FONT, 'Prose-Fraunces-300', 'ASPR Prose Latin', 'Light', 300),
    (ITALIC_FONT, 'Prose-Fraunces-300-Italic', 'ASPR Prose Latin', 'Light Italic', 300),
    ('Noto-Serif-CJK-SC-VF-subset.woff2', 'Prose-CJK-SC-400', 'ASPR Prose CJK SC', 'Regular', 400),
    ('Noto-Serif-VF-subset.woff2', 'Prose-Noto-Serif-300', 'ASPR Prose Serif', 'Light', 300),
    ('Noto-Serif-Italic-VF-subset.woff2', 'Prose-Noto-Serif-300-Italic', 'ASPR Prose Serif', 'Light Italic', 300),
    (PRIMARY_FONT, 'Prose-Fraunces-500', 'ASPR Prose Latin', 'Medium', 500),
    (ITALIC_FONT, 'Prose-Fraunces-500-Italic', 'ASPR Prose Latin', 'Medium Italic', 500),
    ('Noto-Serif-CJK-SC-VF-subset.woff2', 'Prose-CJK-SC-600', 'ASPR Prose CJK SC', 'SemiBold', 600),
    ('Noto-Serif-VF-subset.woff2', 'Prose-Noto-Serif-500', 'ASPR Prose Serif', 'Medium', 500),
    ('Noto-Serif-Italic-VF-subset.woff2', 'Prose-Noto-Serif-500-Italic', 'ASPR Prose Serif', 'Medium Italic', 500),
]
FALLBACK_SCRIPT_RANGES = (
    (0x0370, 0x03FF), (0x0400, 0x052F), (0x1C80, 0x1C8F),
    (0x1F00, 0x1FFF), (0x2DE0, 0x2E5F), (0xA640, 0xA69F),
)
SHARED_PUNCTUATION = set('\u00b7\u2010\u2011\u2012\u2013\u2014\u2015'
                         '\u2018\u2019\u201a\u201c\u201d\u201e'
                         '\u2026\u2032\u2033\u2039\u203a\uff5e')
EXTRA = set('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
            '.,;:!?\'"-()[]{}@#$%^&*+=/<>~`|_ 　、。「」『』・ー〜…')
CJK_RE = re.compile(r'[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\u3000-\u303f\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]')
ASCII = set(range(32, 127))


def collect_charsets(primary):
    chars = set()
    mono = set()
    for folder, pattern in (('content', '*.md'), ('layouts', '*.html')):
        for path in (ROOT / folder).rglob(pattern):
            text = path.read_text(encoding='utf-8')
            chars.update(text)
            mono.update(unescape(text))
    chars.update('中文')
    chars.update(EXTRA)
    cjk = ({c for c in chars if CJK_RE.fullmatch(c) or unicodedata.category(c).startswith('P')}
           | EXTRA | SHARED_PUNCTUATION)
    visible = {ord(c) for c in chars if c.isprintable() and not c.isspace()}
    cjk = set(map(ord, cjk))
    fallback = {cp for cp in visible if not CJK_RE.fullmatch(chr(cp))}
    fallback.update(cp for lo, hi in FALLBACK_SCRIPT_RANGES for cp in range(lo, hi + 1))
    fallback.difference_update(primary, cjk)
    italic = set(mono)
    for folder, pattern in (('assets/css', '*.css'), ('assets/js', '*.js')):
        for path in (ROOT / folder).rglob(pattern):
            italic.update(unescape(path.read_text(encoding='utf-8')))
    italic.update((ROOT / 'hugo.toml').read_text(encoding='utf-8'))
    mono = {ord(c) for c in mono if c.isprintable() and not c.isspace()} | ASCII
    return {'cjk': cjk, 'fallback': fallback, 'mono': mono, 'fraunces-italic': set(map(ord, italic)) | ASCII}, visible


def describe(codepoints):
    return ' '.join(f'U+{cp:04X}' for cp in sorted(codepoints))


def axes(font):
    return {a.axisTag: (a.minValue, a.defaultValue, a.maxValue) for a in font['fvar'].axes} if 'fvar' in font else {}


def report_input(path):
    with TTFont(path, lazy=True) as font:
        if not font.getBestCmap():
            raise ValueError(f'{path}: empty cmap')
        print(f'Input {path.name}: {font["name"].getDebugName(5)}; SHA-256 {sha256(path.read_bytes()).hexdigest()}')


def validate(path, coverage, expected_axes, weight):
    with TTFont(path) as font:
        if (font.flavor != 'woff2' or set(font.getBestCmap()) != coverage or axes(font) != expected_axes
                or font['OS/2'].usWeightClass != weight
                or not all(font['name'].getDebugName(i) for i in (0, 13, 14))):
            raise ValueError(f'{path.name}: unexpected format, cmap, variation axes, weight or license metadata')
        print(f'Output {path.name}: {len(coverage):,} codepoints; {path.stat().st_size:,} B')


def generate_subset(src, dst, requested, kind):
    with TTFont(src, recalcTimestamp=False) as font:
        coverage = requested & font.getBestCmap().keys()
        missing = requested - coverage
        if missing and kind not in ('mono', 'fraunces-italic'):
            print(f'{src.name}: {len(missing)} requested codepoints unsupported: {describe(missing)}')
        if not coverage or (kind in ('mono', 'fraunces-italic') and not ASCII <= coverage):
            raise ValueError(f'{src.name}: required character coverage missing')
        expected_axes = axes(font)
        weight = font['OS/2'].usWeightClass
        options = subset.Options()
        options.name_IDs = [*range(7), 13, 14]
        if kind in ('mono', 'fraunces-italic'):
            options.name_IDs.extend((16, 17))
            options.layout_features = ['*']
        worker = subset.Subsetter(options=options)
        worker.populate(unicodes=sorted(coverage))
        worker.subset(font)
        if kind == 'fraunces-italic' and not font['name'].getDebugName(13):
            font['name'].setName('Licensed under the SIL Open Font License, Version 1.1.', 13, 3, 1, 0x409)
        font.flavor = 'woff2'
        font.save(dst)
    validate(dst, coverage, expected_axes, weight)
    return coverage


def generate_prose_face(src, dst, family, style, weight):
    with TTFont(src, recalcTimestamp=False) as font:
        coverage = set(font.getBestCmap())
        expected_axes = axes(font)
        minimum, _, maximum = expected_axes.pop('wght')
        if not minimum <= weight <= maximum:
            raise ValueError(f'{src.name}: Prose weight {weight} outside source range')
        instantiateVariableFont(font, {'wght': weight}, inplace=True)
        italic = 'Italic' in style
        bold = weight == 700
        legacy_family = family if weight in (400, 700) else f'{family} {style.removesuffix(" Italic")}'
        legacy_style = ('Bold Italic' if italic else 'Bold') if bold else ('Italic' if italic else 'Regular')
        postscript = f'{family.replace(" ", "")}-{style.replace(" ", "")}'
        names = font['name']
        for name_id, value in {
            1: legacy_family, 2: legacy_style, 3: f'{names.getDebugName(5)};ASPR;{postscript}',
            4: f'{family} {style}', 6: postscript, 16: family, 17: style,
            13: names.getDebugName(13) or 'Licensed under the SIL Open Font License, Version 1.1.',
            14: names.getDebugName(14) or 'https://openfontlicense.org/',
        }.items():
            records = [(r.platformID, r.platEncID, r.langID) for r in names.names if r.nameID == name_id]
            for platform, encoding, language in records or [(3, 1, 0x409)]:
                names.setName(value, name_id, platform, encoding, language)
        fs_bits = (0x20 if bold else 0) | (0x01 if italic else 0) or 0x40
        mac_bits = (0x01 if bold else 0) | (0x02 if italic else 0)
        font['OS/2'].fsSelection = (font['OS/2'].fsSelection & ~0x61) | fs_bits
        font['head'].macStyle = (font['head'].macStyle & ~0x03) | mac_bits
        font.save(dst)
    validate(dst, coverage, expected_axes, weight)


def generate(staging, source_dir, output_dir, prose_only):
    ordinary = {} if prose_only else {dst: (source_dir / src, kind) for src, dst, kind in FONTS_TO_SUBSET}
    prose_sources = {
        src: (source_dir / src if src == ITALIC_FONT else (staging if src in ordinary else output_dir) / src)
        for src, *_ in PROSE_FACES
    }
    inputs = {src for src, _ in ordinary.values()}
    inputs.update(path for path in prose_sources.values() if path.parent != staging)
    missing = sorted(path for path in inputs if not path.is_file())
    if missing:
        raise FileNotFoundError('Missing font inputs: ' + ', '.join(map(str, missing)))
    print(f'fontTools {fontTools.__version__}')
    for path in sorted(inputs):
        report_input(path)
    with TTFont(prose_sources[ITALIC_FONT], lazy=True) as font:
        if len(font.getBestCmap()) != 223:
            raise ValueError(f'{prose_sources[ITALIC_FONT]}: expected the full 223-codepoint Fraunces Italic input')
    if ordinary:
        with TTFont(output_dir / PRIMARY_FONT) as font:
            primary = set(font.getBestCmap())
        charsets, visible = collect_charsets(primary)
        for kind, codepoints in charsets.items():
            print(f'{kind}: {len(codepoints):,} requested codepoints')
        normal_coverage = primary.copy()
        for dst, (src, kind) in ordinary.items():
            coverage = generate_subset(src, staging / dst, charsets[kind], kind)
            if kind == 'mono':
                missing_mono = charsets[kind] - coverage
                print(f'Monospace corpus unsupported by source ({len(missing_mono)}; system fallback): '
                      f'{describe(missing_mono)}')
            elif dst not in (ITALIC_FONT, 'Noto-Serif-Italic-VF-subset.woff2'):
                normal_coverage.update(coverage)
        print(f'Normal SC-first stack uncovered corpus codepoints (system fallback): {describe(visible - normal_coverage)}')
    for src, name, family, style, weight in PROSE_FACES:
        generate_prose_face(prose_sources[src], staging / f'{name}.woff2', family, style, weight)
    return [*ordinary, *(f'{name}.woff2' for _, name, *_ in PROSE_FACES)]


class RollbackError(RuntimeError):
    pass


def publish(staging, output_dir, names):
    backups = staging / 'backups'
    backups.mkdir()
    for name in names:
        if (output_dir / name).exists():
            shutil.copy2(output_dir / name, backups / name)
    installed = []
    try:
        for name in names:
            (staging / name).replace(output_dir / name)
            installed.append(name)
    except BaseException:
        failures = []
        for name in reversed(installed):
            try:
                backup = backups / name
                if backup.exists():
                    backup.replace(output_dir / name)
                else:
                    (output_dir / name).unlink()
            except OSError as error:
                failures.append(f'{name}: {error}')
        if failures:
            raise RollbackError(f'Restore failed; retained staging at {staging}: {"; ".join(failures)}')
        raise


def update_fonts(prose_only, source_dir=SOURCE_FONT_DIR, output_dir=OUTPUT_FONT_DIR):
    staging_root = ROOT if output_dir == OUTPUT_FONT_DIR else output_dir.parent
    staging = Path(tempfile.mkdtemp(prefix='.fonts-', dir=staging_root))
    preserve = False
    try:
        names = generate(staging, source_dir, output_dir, prose_only)
        publish(staging, output_dir, names)
    except RollbackError:
        preserve = True
        raise
    finally:
        if not preserve:
            shutil.rmtree(staging)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--prose-only', action='store_true',
                        help='Refresh Prose from the full local Fraunces Italic and the existing published inputs.')
    update_fonts(parser.parse_args().prose_only)
