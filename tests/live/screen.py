"""Capture the pane in a temporary Claude Code session under tmux."""

import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
KEY = 'render-check-not-a-real-key'
FIXTURE_TIMESTAMP = '2024-01-15T12:00:00.000Z'
SAMPLE_LOG_DIR = Path('/', 'home', 'fixture-user', 'logs')
QUESTION_A = (
    'Can you check whether the test server copied the complete field-notes archive, including the sketches '
    'and the photos, and tell me when the copy finished, whether the scheduled job is still active, and '
    'which parts of the archive I would need to copy again if the sample log shows that any files were skipped'
)
QUESTION_B = 'Hoe staat het met de kaart van de oefenroute en welke delen van de route staan er al op?'
QUESTION_C = 'What happened to the scheduled import of sample readings?'
QUESTION_D = 'Is the final archive check ready yet?'
QUESTION_LONG = (
    'Can you review this long request?\n'
    'Secondline begins on its own row.\n'
    'Thirdline begins on its own row. '
    'The background context describes the project and its history for the review. '
    'The first milestone established a clear direction for the entire working group. '
    'The second milestone brought together the evidence from every previous discussion. '
    'The third milestone checked whether the available material covered all requirements. '
    'The fourth milestone compared the available choices against the agreed objectives. '
    'The fifth milestone recorded the remaining questions for a careful later assessment. '
    'The sixth milestone confirmed the responsibilities and next actions for each person. '
    'The seventh milestone reviewed the final outcome and the supporting information. '
    'The final detail is LONGQUESTIONEND'
)
ANSWER_LONG = 'The long request was reviewed successfully LONGANSWEREND.'
LONG_LINE = ('The archive copy includes sorted folders of field notes, photos, and sketches for each stop along the practice route, including the footbridge and the old marker. ' * 2)[:150].rstrip()
CODE_LINE = 'codecheck' * 13 + 'cod'
ANSWER_A = (
    '**Result:** The test server copied the complete field-notes archive, including the sketches and photos from all six stops on the practice route ZEBRAONE. '
    'The next scheduled copy is set for tomorrow morning, and the sample log will list any files that cannot be read during that run ZEBRATWO. '
    'The file counts match the original archive, so each stop on the route has its full set of notes and photos in the copy ZEBRATHREE.\n\n'
    + LONG_LINE + '\n\n```\n' + CODE_LINE + f'\n```\n{SAMPLE_LOG_DIR}\n&nbsp;\n'
    '<voice lang="en" kind="done">The archive copy is complete.</voice>'
)
ANSWER_C = 'The import is complete. The sample readings are ready to plot.'
UPDATE = 'The file counts match across the archive and its copy UPDATECHECK.'
RESUME_PAIRS = [(QUESTION_A, ANSWER_A), (QUESTION_B, ANSWER_A), (QUESTION_C, ANSWER_C), (QUESTION_D, None)]
SEEDED_PAIRS = [
    (QUESTION_A, ANSWER_A),
    ('Is the seeded report ready for review?', 'The seeded report is ready for review AMBERTWO.'),
    ('Is the seeded final check ready?', None),
    (QUESTION_LONG, ANSWER_LONG),
]
ESC = re.compile(r'\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)')


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, check=True).stdout


def expectations(pairs):
    script = '''
import { cleanReply, gistOf } from './hooks/core';
import { questionLines } from './hooks/text';
const pairs = JSON.parse(await Bun.stdin.text());
const items = pairs.map(([question, answer]) => ({
  q: questionLines(question).join(' '),
  g: answer ? gistOf(answer) : [],
  reply: answer ? cleanReply(answer) : null,
}));
console.log(JSON.stringify(items));
'''
    result = subprocess.run(
        ['bun', '-e', script], cwd=REPO, input=json.dumps(pairs),
        text=True, capture_output=True, check=True,
    )
    return json.loads(result.stdout)


class Screen:
    def __init__(self, layout, width, theme, fixture):
        self.tmp = tempfile.TemporaryDirectory(prefix='my-answers-')
        self.home = Path(self.tmp.name)
        self.config = self.home / 'config'
        self.project = self.home / 'project'
        self.config.mkdir()
        self.project.mkdir()
        self.id = str(uuid.uuid4())
        self.tmux = 'answers-' + uuid.uuid4().hex[:12]
        self.layout = layout
        self.width = width
        self.rows = 50 if layout == 'fullscreen' else 120
        self.theme = theme
        self.fixture = fixture
        self.pairs = RESUME_PAIRS if fixture == 'R' else SEEDED_PAIRS
        self.plugin = REPO
        self.n = 0
        self.body_width = None
        self.separator = None
        settings = {'tui': 'fullscreen'} if layout == 'fullscreen' else {}
        if fixture == 'S':
            self.plugin = self.home / 'my-answers'
            for name in ('hooks', 'types'):
                shutil.copytree(REPO / name, self.plugin / name)
            manifest_path = Path('.claude-plugin/plugin.json')
            manifest = json.loads((REPO / manifest_path).read_text())
            manifest['userConfig']['liveTestSeed'] = {'type': 'boolean', 'default': False}
            target = self.plugin / manifest_path
            target.parent.mkdir()
            target.write_text(json.dumps(manifest))
            settings['pluginConfigs'] = {'my-answers@inline': {'options': {'liveTestSeed': True}}}
        (self.config / 'settings.json').write_text(json.dumps(settings))
        local = {
            'hasCompletedOnboarding': True,
            'theme': theme,
            'customApiKeyResponses': {'approved': [KEY[-20:]], 'rejected': []},
            'projects': {str(self.project): {'hasTrustDialogAccepted': True}},
        }
        (self.config / '.claude.json').write_text(json.dumps(local))
        self.write_transcript()

    def write_transcript(self):
        folder = self.config / 'projects' / re.sub('[^A-Za-z0-9]', '-', str(self.project))
        folder.mkdir(parents=True)
        records = []
        parent = None
        pairs = self.pairs
        if self.fixture == 'R':
            pairs = [(pairs[0][0], None), pairs[1], ('<task-notification><tool-use-id>tool-1</tool-use-id>background done</task-notification>', UPDATE), *pairs[2:]]
        for question, answer in pairs:
            sequence = [('user', question), ('assistant', answer)]
            if self.fixture == 'R' and question == QUESTION_A:
                sequence = [('user', question), ('assistant', 'Checking the archive now.')]
            if self.fixture == 'R' and question == QUESTION_B:
                sequence = [('user', question), ('assistant', 'Checking the map now.'), ('assistant', answer)]
            for role, text in sequence:
                if text is None:
                    continue
                ident = str(uuid.uuid4())
                content = text if role == 'user' else [{'type': 'text', 'text': text}]
                if self.fixture == 'R' and role == 'assistant' and question == QUESTION_A:
                    content.append({'type': 'tool_use', 'id': 'tool-0', 'name': 'Bash', 'input': {'command': 'sleep 5', 'run_in_background': True}})
                if self.fixture == 'R' and role == 'assistant' and question == QUESTION_B and text == 'Checking the map now.':
                    content.append({'type': 'tool_use', 'id': 'tool-1', 'name': 'Bash', 'input': {'command': 'sleep 5', 'run_in_background': True}})
                row = {
                    'type': role, 'uuid': ident, 'parentUuid': parent,
                    'sessionId': self.id, 'timestamp': FIXTURE_TIMESTAMP,
                    'cwd': str(self.project), 'isSidechain': False, 'userType': 'external',
                    'version': '2.1.325', 'message': {'role': role, 'content': content},
                }
                records.append(row)
                parent = ident
                if role == 'assistant':
                    for block in content:
                        if block.get('type') != 'tool_use':
                            continue
                        result_id = str(uuid.uuid4())
                        result = {
                            'type': 'user', 'uuid': result_id, 'parentUuid': parent,
                            'sessionId': self.id, 'timestamp': FIXTURE_TIMESTAMP,
                            'cwd': str(self.project), 'isSidechain': False, 'userType': 'external',
                            'version': '2.1.325', 'message': {'role': 'user', 'content': [
                                {'type': 'tool_result', 'tool_use_id': block['id'], 'content': 'ok'},
                            ]},
                        }
                        records.append(result)
                        parent = result_id
        (folder / (self.id + '.jsonl')).write_text(''.join(json.dumps(row) + '\n' for row in records))

    def seed(self):
        items = []
        now = int(time.time() * 1000)
        for index, ((question, answer), expected) in enumerate(zip(self.pairs, expectations(self.pairs)), 1):
            item = {
                'id': index, 'question': question, 'isPart': len(question) > 600,
                'askedMs': now - (7 if index == 1 else 3) * 60_000, 'replies': [],
                'state': 'answered' if answer else 'waiting',
                'rev': 1 if answer else 0, 'seenRev': 1 if question == QUESTION_LONG else 0,
            }
            if answer:
                item['replies'].append({'gist': expected['g'], 'text': expected['reply'], 'atMs': now - 2 * 60_000, 'kind': 'answer'})
                if index == 1:
                    item['replies'].append({'gist': [UPDATE], 'text': UPDATE, 'atMs': now - 60_000, 'kind': 'update'})
            items.append(item)
        seed = {'sessionId': 'seed', 'items': items, 'selectedId': None, 'expandedId': None}
        digest = hashlib.sha256(b'my-answers@inline').hexdigest()[:12]
        path = self.config / 'plugins' / 'store' / f'my-answers_inline-{digest}.json'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({'answers:seed': seed}))

    def launch(self, resume):
        env = {key: value for key, value in os.environ.items() if key in ('PATH', 'LANG', 'LC_ALL')}
        env.update(HOME=str(self.home), TERM='xterm-256color', CLAUDE_CONFIG_DIR=str(self.config), ANTHROPIC_API_KEY=KEY)
        args = ['claude', '--plugin-dir', self.plugin]
        if resume:
            args.extend(['--resume', self.id])
        variables = ' '.join(shlex.quote(key + '=' + value) for key, value in env.items())
        command = 'exec env -i ' + variables + ' ' + ' '.join(shlex.quote(str(arg)) for arg in args)
        run('tmux', '-u', 'new-session', '-d', '-s', self.tmux, '-x', str(self.width), '-y', str(self.rows), '-c', str(self.project), command)
        self.wait(lambda text: '❯' in text)
        self.send('/my-answers', literal=True)
        time.sleep(0.4)
        self.send('Enter')
        return self.wait(lambda text: 'MY ANSWERS' in text)

    def start(self):
        if self.fixture == 'S':
            self.seed()
            self.launch(False)
            return
        # R must exercise resume, not silently substitute the seeded path.
        self.launch(True)

    def send(self, key, literal=False):
        args = ['tmux', 'send-keys', '-t', self.tmux]
        if literal:
            args.append('-l')
        run(*args, key)

    def pane_rows(self, text):
        lines = text.splitlines()
        if self.layout == 'inline':
            top = next((index for index, line in enumerate(lines) if re.match(r'^╭─+✕─*╮', line)), None)
            if top is None:
                return []
            bottom = next((index for index in range(top + 1, len(lines)) if re.match(r'^╰─+╯', lines[index])), len(lines))
            return [line[1:-1] for line in lines[top + 1:bottom] if line.startswith('│')]
        # The dock separator precedes the pane on every content row.
        border = next((line for line in lines if '│╭' in line), '')
        if border:
            self.separator = border.index('│╭')
        if self.separator is None:
            return []
        return [line[self.separator + 1:] for line in lines if len(line) > self.separator and line[self.separator] == '│']

    def capture(self):
        raw = run('tmux', 'capture-pane', '-p', '-e', '-t', self.tmux)
        self.n += 1
        output = Path(os.environ.get('RENDERS_DIR', str(REPO / 'renders')))
        output.mkdir(parents=True, exist_ok=True)
        name = f'{self.layout}-{self.theme}-{self.width}-{self.fixture}-{self.n:03}.ansi'
        (output / name).write_text(raw)
        plain = ESC.sub('', raw)
        rows = self.pane_rows(plain)
        border = next((re.search(r'╭(─+)╮', row) for row in rows if re.search(r'╭(─+)╮', row)), None)
        if border:
            self.body_width = len(border.group(1)) + 2
        print(f'{name}: pane body width {self.body_width}', flush=True)
        return plain

    def wait(self, predicate, seconds=35):
        deadline = time.monotonic() + seconds
        last = ''
        while time.monotonic() < deadline:
            last = run('tmux', 'capture-pane', '-p', '-t', self.tmux)
            if predicate(last):
                return last
            time.sleep(0.25)
        raise TimeoutError(last)

    def close(self):
        subprocess.run(['tmux', 'kill-session', '-t', self.tmux], capture_output=True)
        shutil.rmtree(self.home, ignore_errors=True)
        self.tmp._finalizer.detach()
