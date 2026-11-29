#!/usr/bin/env python3

import json
import os
import re
import subprocess
import sys
import unicodedata
import urllib.request

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SOURCE_FONT_DIR = 'scripts/font-sources'
OUTPUT_FONT_DIR = 'static/fonts'
PRIMARY_FONT = os.path.join(OUTPUT_FONT_DIR, 'fraunces-latin-full-normal.woff2')
FONTS_TO_SUBSET = [
    ('NotoSerifCJKsc-VF.ttf', 'Noto-Serif-CJK-SC-VF-subset.woff2', 'cjk'),
    ('NotoSerifCJKjp-VF.ttf', 'Noto-Serif-CJK-JP-VF-subset.woff2', 'cjk'),
    ('NotoSerifCJKkr-VF.ttf', 'Noto-Serif-CJK-KR-VF-subset.woff2', 'cjk'),
    ('NotoSerif-VariableFont_wdth,wght.ttf', 'Noto-Serif-VF-subset.woff2', 'fallback'),
    ('NotoSerif-Italic-VariableFont_wdth,wght.ttf', 'Noto-Serif-Italic-VF-subset.woff2', 'fallback'),
]
PROSE_FACES = [
    ('fraunces-latin-full-normal.woff2', 'Prose-Fraunces-300', 'ASPR Prose Latin', 'Light', 300),
    ('fraunces-latin-full-italic.woff2', 'Prose-Fraunces-300-Italic', 'ASPR Prose Latin', 'Light Italic', 300),
    *[(f'Noto-Serif-CJK-{locale}-VF-subset.woff2', f'Prose-CJK-{locale}-400', f'ASPR Prose CJK {locale}', 'Regular', 400)
      for locale in ('SC', 'JP', 'KR')],
    ('Noto-Serif-VF-subset.woff2', 'Prose-Noto-Serif-400', 'ASPR Prose Serif', 'Regular', 400),
    ('Noto-Serif-Italic-VF-subset.woff2', 'Prose-Noto-Serif-400-Italic', 'ASPR Prose Serif', 'Italic', 400),
]
FALLBACK_SCRIPT_RANGES = (
    (0x0370, 0x03FF),  # Greek and Coptic
    (0x0400, 0x052F),  # Cyrillic and Supplement
    (0x1C80, 0x1C8F),  # Cyrillic Extended-C
    (0x1F00, 0x1FFF),  # Greek Extended
    (0x2DE0, 0x2E5F),  # Cyrillic Extended-A
    (0xA640, 0xA69F),  # Cyrillic Extended-B
)
SHARED_PUNCTUATION = set(
    '\u00b7'
    '\u2010\u2011\u2012\u2013\u2014\u2015'
    '\u2018\u2019\u201a\u201c\u201d\u201e'
    '\u2026\u2032\u2033\u2039\u203a'
    '\uff5e'
)


def _load_primary_chars():
    if not os.path.exists(PRIMARY_FONT):
        raise FileNotFoundError(PRIMARY_FONT)
    return {chr(cp) for cp in TTFont(PRIMARY_FONT).getBestCmap()}


def _extract_tree(comment, chars, seen):
    cid = comment.get('id')
    if not cid or cid in seen:
        return 0
    seen.add(cid)
    raw = (comment.get('commentText') or comment.get('comment') or '')
    text = re.sub(r'<[^>]+>', '', raw).strip() + ' ' + (comment.get('nick') or '')
    chars.update(text)
    count = 1
    for reply in (comment.get('replies') or []):
        count += _extract_tree(reply, chars, seen)
    return count

def fetch_twikoo_chars(env_id):
    chars = set()
    seen = set()

    # GET_RECENT_COMMENTS - 收集所有评论 URL
    urls = set()
    page = 1
    while True:
        try:
            body = json.dumps({'event': 'GET_RECENT_COMMENTS', 'pageSize': 100, 'page': page}).encode()
            req = urllib.request.Request(env_id, data=body,
                headers={'Content-Type': 'application/json', 'User-Agent': 'subset-fonts/1.0'})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read())
            items = data.get('data') or []
            new_urls = 0
            for item in items:
                url = item.get('url')
                if url and url not in urls:
                    urls.add(url)
                    new_urls += 1
            print(f'  扫描第 {page} 页: +{new_urls} 个新 URL')
            if new_urls == 0:
                break
            page += 1
        except Exception as e:
            print(f'  ✗ 扫描失败: {e}')
            break

    # COMMENT_GET - 获取完整评论树
    total = 0
    for url in sorted(urls):
        try:
            body = json.dumps({'event': 'COMMENT_GET', 'url': url}).encode()
            req = urllib.request.Request(env_id, data=body,
                headers={'Content-Type': 'application/json', 'User-Agent': 'subset-fonts/1.0'})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read())
            comments = data.get('data') or []
            for comment in comments:
                total += _extract_tree(comment, chars, seen)
        except Exception as e:
            print(f'  ✗ COMMENT_GET {url} 失败: {e}')

    print(f'  共 {len(urls)} 个页面，{total} 条评论/回复')
    return chars

def generate_prose_faces():
    for source, output, family, style, weight in PROSE_FACES:
        src = os.path.join(OUTPUT_FONT_DIR, source)
        dst = os.path.join(OUTPUT_FONT_DIR, f'{output}.woff2')
        with TTFont(src, recalcTimestamp=False) as font:
            instantiateVariableFont(font, {'wght': weight}, inplace=True)
            italic = 'Italic' in style
            legacy_family = f'{family} Light' if weight == 300 else family
            legacy_style = 'Italic' if italic else 'Regular'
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
            font['OS/2'].fsSelection = (font['OS/2'].fsSelection & ~0x61) | (0x01 if italic else 0x40)
            font['head'].macStyle = (font['head'].macStyle & ~0x03) | (0x02 if italic else 0)
            font.save(dst)
        print(f'  {source}: {os.path.getsize(src):,} B -> {output}.woff2: {os.path.getsize(dst):,} B')


def main():
    # 提取中日韩字符
    # 一-鿿  CJK Unified Ideographs
    # ぀-ゟ  Hiragana
    # ゠-ヿ  Katakana
    # 　-〿  CJK Symbols and Punctuation
    # ᄀ-ᇿ  Hangul Jamo
    # ㄰-㆏  Hangul Compatibility Jamo
    # 가-힣  Hangul Syllables
    CJK_RE = re.compile(r'[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\u3000-\u303f\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]')

    all_chars = set()
    for root, _, files in os.walk('content'):
        for f in files:
            if f.endswith('.md'):
                all_chars.update(open(os.path.join(root, f), encoding='utf-8').read())
    for root, _, files in os.walk('layouts'):
        for f in files:
            if f.endswith('.html'):
                all_chars.update(open(os.path.join(root, f), encoding='utf-8').read())

    # 评论区字符
    twikoo_chars = fetch_twikoo_chars('https://comment.aspr-works.top')
    print(f'从评论区提取到 {len(twikoo_chars)} 个字符')
    all_chars.update(twikoo_chars)

    # 额外补充 ASCII 常用字符 + 日文常用标点
    extra = set(
        '0123456789'
        'abcdefghijklmnopqrstuvwxyz'
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
        '.,;:!?\'"-()[]{}@#$%^&*+=/<>~`|_ '
        '　、。「」『』'
        '・ー〜…'
    )
    all_chars.update(extra)

    cjk_chars = {c for c in all_chars if CJK_RE.fullmatch(c)}
    punctuation_chars = {c for c in all_chars if unicodedata.category(c).startswith('P')}
    cjk_subset_chars = cjk_chars | extra | punctuation_chars | SHARED_PUNCTUATION

    # 字符分配：Fraunces 承载拉丁；CJK 字体承载中日韩和标点；Noto Serif 只保留其余字符
    primary_chars = _load_primary_chars()
    fallback_chars = {
        c for c in all_chars
        if c.isprintable()
        and not c.isspace()
        and not CJK_RE.fullmatch(c)
        and c not in primary_chars
    }
    for start, end in FALLBACK_SCRIPT_RANGES:
        fallback_chars.update(chr(cp) for cp in range(start, end + 1))
    fallback_chars.difference_update(primary_chars)
    fallback_chars.difference_update(cjk_subset_chars)

    cjk_han_count = len([c for c in cjk_chars if '\u4e00' <= c <= '\u9fff'])
    kana_count = len([c for c in cjk_chars if
                      '\u3040' <= c <= '\u309f' or '\u30a0' <= c <= '\u30ff'])
    hangul_count = len([c for c in cjk_chars if
                        '\u1100' <= c <= '\u11ff' or
                        '\u3130' <= c <= '\u318f' or
                        '\uac00' <= c <= '\ud7af'])
    print(f'找到 {len(all_chars)} 个唯一字符（{cjk_han_count} 个汉字 + {kana_count} 个假名 + {hangul_count} 个韩文）')
    print(f'  CJK 子集: {len(cjk_subset_chars)} 个字符（含 {len(punctuation_chars | SHARED_PUNCTUATION)} 个共享标点）；回退子集: {len(fallback_chars)} 个字符')

    # 写入临时文件
    charsets = {
        'cjk': cjk_subset_chars,
        'fallback': fallback_chars,
    }
    tmp_paths = {}
    for key, char_set in charsets.items():
        tmp = f'scripts/_subset_chars_{key}.txt'
        tmp_paths[key] = tmp
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(''.join(sorted(char_set)))

    # 子集化
    subset_complete = True
    for src_name, dst_name, charset_key in FONTS_TO_SUBSET:
        src = os.path.join(SOURCE_FONT_DIR, src_name)
        dst = os.path.join(OUTPUT_FONT_DIR, dst_name)
        if not os.path.exists(src):
            print(f'  跳过: {src_name} 不存在')
            subset_complete = False
            continue

        result = subprocess.run([
            sys.executable, '-m', 'fontTools', 'subset', src,
            f'--text-file={tmp_paths[charset_key]}',
            '--flavor=woff2',
            f'--output-file={dst}',
        ], capture_output=True, text=True)

        if result.returncode == 0:
            old_kb = os.path.getsize(src) // 1024
            new_kb = os.path.getsize(dst) // 1024
            print(f'  ✓ {src_name}: {old_kb}KB → {new_kb}KB（{new_kb/old_kb*100:.0f}%）')
        else:
            print(f'  ✗ {src_name} 失败: {result.stderr}')
            subset_complete = False

    # 清理
    for tmp in tmp_paths.values():
        os.remove(tmp)
    if not subset_complete:
        sys.exit('字体子集未全部更新；Prose 实例未重新生成。')
    generate_prose_faces()
    print('完成！')

if __name__ == '__main__':
    if sys.argv[1:] == ['--prose-only']:
        generate_prose_faces()
    else:
        main()
