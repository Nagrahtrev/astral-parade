"""Archived from scripts/subset-fonts.py. Python standard library only.

If comments return, explicitly call fetch_twikoo_chars with the public
Twikoo endpoint (formerly https://comment.aspr-works.top) and merge its
result into all_chars before assigning font subsets. The active generator
does not load this module.
"""

import json
import re
import urllib.request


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
