"""Service Worker（fx-sw.js）の公開手順の漏れを調べる（CI 用。Python 3 の標準ライブラリだけで動く）

使い方（リポジトリ直下で）:
  python tests/check-sw.py              一覧の検査だけ
  python tests/check-sw.py <基準の commit>  一覧の検査に加えて、版（VERSION）の上げ忘れも調べる

調べること:
  1. js/ と vendor/ の .js がすべて SHELL（LIBS を含む）に入っているか（漏れるとオフラインで動かない）
  2. SHELL に書いたローカルのファイルが実在するか（無いと install が失敗する）
  3. fx-dashboard.html の integrity が、同梱したファイルの中身と一致するか（ずれると読み込まれない）
  4. 基準の commit から SHELL のファイルが変わったのに VERSION が同じでないか（同じだと利用者に届かない）
"""
import base64
import hashlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SW = 'fx-sw.js'


def parse_sw(text):
    """VERSION と、install でキャッシュするローカルのファイル（SHELL と、そこに展開する LIBS）を返す"""
    m = re.search(r"const VERSION = '([^']+)'", text)
    if not m:
        raise ValueError(f'{SW} に VERSION が見つかりません')
    shell = []
    for name in ('SHELL', 'LIBS'):
        block = re.search(rf'const {name} = \[(.*?)\];', text, re.S)
        if block:
            shell += [p[2:] for p in re.findall(r"'(\./[^']+)'", block.group(1))]
        elif name == 'SHELL':
            raise ValueError(f'{SW} に SHELL が見つかりません')
    return m.group(1), shell


def sri(path):
    return 'sha384-' + base64.b64encode(hashlib.sha384(path.read_bytes()).digest()).decode()


def git(*args):
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True, encoding='utf-8')


def main():
    errors = []
    version, shell = parse_sw((ROOT / SW).read_text(encoding='utf-8'))

    for d in ('js', 'vendor'):
        for js in sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / d).glob('*.js')):
            if js not in shell:
                errors.append(f'{js} が {SW} の SHELL（LIBS）にありません')
    for f in shell:
        if not (ROOT / f).is_file():
            errors.append(f'SHELL の {f} が存在しません')

    # 画面が integrity 付きで読み込むファイルは、ハッシュが中身と一致するか
    html = (ROOT / 'fx-dashboard.html').read_text(encoding='utf-8')
    for src, want in re.findall(r'<script[^>]*\ssrc="([^"]+)"[^>]*\sintegrity="([^"]+)"', html):
        if '://' in src:
            continue
        if not (ROOT / src).is_file():
            errors.append(f'fx-dashboard.html の {src} が存在しません')
        elif sri(ROOT / src) != want:
            errors.append(f'{src} の integrity が中身と一致しません')

    base = sys.argv[1] if len(sys.argv) > 1 else ''
    if base and set(base) != {'0'}:
        diff = git('diff', '--name-only', base)  # 作業ツリーと比べる（CI では HEAD と同じ。手元ではコミット前の変更も見る）
        old = git('show', f'{base}:{SW}')
        if diff.returncode or old.returncode:
            print(f'注意: 基準 {base} と比べられないため、版の検査を飛ばします', file=sys.stderr)
        else:
            changed = sorted(set(diff.stdout.split()) & set(shell))
            old_version, _ = parse_sw(old.stdout)
            if changed and old_version == version:
                errors.append(f'画面のファイルが変わったのに VERSION が {version} のままです（{", ".join(changed)}）')
            print(f'版: {old_version} → {version}、変わった画面のファイル: {len(changed)} 件')

    print(f'SHELL: {len(shell)} 件、VERSION: {version}')
    for e in errors:
        print(f'✗ {e}')
    if errors:
        sys.exit(1)
    print('問題なし')


if __name__ == '__main__':
    main()
