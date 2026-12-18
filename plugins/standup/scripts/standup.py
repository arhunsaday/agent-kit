#!/usr/bin/env python3
"""Print my commits and Claude prompts since the last working day, for /standup."""
import json, subprocess, sys
from datetime import date, datetime, timedelta
from pathlib import Path

def last_working_day(today):
    back = {0: 3, 6: 2}.get(today.weekday(), 1)  # Monday -> Friday, Sunday -> Friday
    return today - timedelta(days=back)

today = date.today()
since = today - timedelta(days=int(sys.argv[1])) if len(sys.argv) > 1 and sys.argv[1].isdigit() else last_working_day(today)
start = datetime.combine(since, datetime.min.time())

def git(*args):
    return subprocess.run(['git', *args], capture_output=True, text=True).stdout.strip()

root = git('rev-parse', '--show-toplevel')
print(f'Since {since} ({root or "not a git repo"})\n')
if root:
    me = git('config', 'user.name')
    print('## Commits')
    print(git('log', '--all', f'--author={me}', f'--since={start:%Y-%m-%d}', '--format=%ad %s (%D)', '--date=short') or '(none)')
    print('\n## Open branches\n' + (git('branch', '--no-merged', 'main', '--format=%(refname:short)') or '(none)'))

# Transcripts: ~/.claude/projects/<cwd with / and . replaced by ->/*.jsonl
folder = Path.home() / '.claude/projects' / (root or str(Path.cwd())).replace('/', '-').replace('.', '-')
print('\n## Claude prompts')
for f in sorted(folder.glob('*.jsonl')):
    if datetime.fromtimestamp(f.stat().st_mtime) < start:
        continue
    for line in f.open():
        try:
            e = json.loads(line)
        except ValueError:
            continue
        msg = e.get('message') or {}
        text = msg.get('content')
        if e.get('type') != 'user' or e.get('isMeta') or not isinstance(text, str) or text.startswith(('<', '/')):
            continue
        ts = datetime.fromisoformat(e['timestamp'].replace('Z', '+00:00')).astimezone().replace(tzinfo=None)
        if ts >= start:
            print(f'- {ts:%a %H:%M} {text.strip().splitlines()[0][:140]}')
            break  # first prompt of the session is its goal
