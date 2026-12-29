"""Run python3 tests/live/test_pane.py on a host with Claude Code, Bun and tmux."""

import re
import time
import unittest

from screen import CODE_LINE, LONG_LINE, QUESTION_LONG, RESUME_PAIRS, SEEDED_PAIRS, Screen, expectations


def normal(text):
    return re.sub(r'\s+', ' ', re.sub(r'[│╭╮╰╯─]', '', text)).strip()


def compact(text):
    return re.sub(r'\s+', '', normal(text))


def pane_text(screen, capture):
    return '\n'.join(screen.pane_rows(capture))


def visible_cards(screen, captures):
    for capture in captures:
        for card in re.split(r'^\s*╭─+╮.*$', pane_text(screen, capture), flags=re.MULTILINE)[1:]:
            yield normal(card.split('╰', 1)[0])


def step(screen, key):
    screen.send(key)
    time.sleep(0.15)
    return screen.capture()


def scroll_to_end(screen):
    captures = []
    previous = None
    unchanged = 0
    for _ in range(220):
        capture = step(screen, 'Down')
        captures.append(capture)
        current = pane_text(screen, capture)
        if current == previous:
            unchanged += 1
        else:
            unchanged = 0
        if unchanged >= 3:
            break
        previous = current
    else:
        raise AssertionError('pane did not reach the end after 220 Down keys')
    return captures


class PaneTest(unittest.TestCase):
    def test_layouts_widths_themes_and_fixtures(self):
        configurations = [('fullscreen', width, target) for width, target in ((110, 39), (140, 62), (250, 89))]
        configurations += [('inline', width, None) for width in (38, 60, 100)]
        for layout, width, target in configurations:
            for theme in ('dark', 'light'):
                for fixture, pairs in (('R', RESUME_PAIRS), ('S', SEEDED_PAIRS)):
                    with self.subTest(layout=layout, width=width, theme=theme, fixture=fixture):
                        screen = Screen(layout, width, theme, fixture)
                        try:
                            screen.start()
                            initial = screen.capture()
                            self.assertIn('1 waiting', normal(initial))
                            if target is not None:
                                self.assertIsNotNone(screen.body_width)
                                self.assertLessEqual(abs(screen.body_width - target), 4)
                            initial_sweep = []
                            if fixture == 'S':
                                if width >= 60:
                                    self.assertIn('answers: 2 new · 1 waiting', normal(initial))
                                initial_sweep = [step(screen, 'Home'), *scroll_to_end(screen)]
                                initial_text = [normal(' '.join(screen.pane_rows(capture))) for capture in initial_sweep]
                                for marker in ('answered 2m ago', '3m ago', '● new'):
                                    self.assertTrue(any(marker in text for text in initial_text), f'missing {marker!r} in initial sweep')
                            captures = [initial, *initial_sweep, step(screen, 'j')]
                            # R starts on waiting #4, S on unseen answered #2.
                            # Select answered fixture A (#1) explicitly in both.
                            if fixture == 'R':
                                captures.append(step(screen, 'j'))
                                captures.append(step(screen, 'j'))
                            # Bring the selected card into view before expanding it.
                            captures.extend(scroll_to_end(screen))
                            expanded = step(screen, 'e')
                            captures.append(expanded)
                            self.assertNotIn('You asked:', normal(pane_text(screen, expanded)))
                            self.assertIn('ZEBRAONE', normal(pane_text(screen, expanded)))
                            expanded_captures = [expanded, *scroll_to_end(screen)]
                            captures.extend(expanded_captures[1:])
                            expanded_text = [normal(pane_text(screen, capture)) for capture in expanded_captures]
                            self.assertFalse(any('You asked:' in text for text in expanded_text))
                            heading = r'\bAnswer\b' if fixture == 'R' else r'\bAnswer\s*·\s*2m ago\b'
                            self.assertTrue(any(re.search(heading, text) for text in expanded_text))
                            self.assertTrue(any('ZEBRAONE' in text for text in expanded_text))
                            for marker in ('ZEBRATWO', 'ZEBRATHREE'):
                                self.assertTrue(any(marker in text for text in expanded_text))
                            for line in (LONG_LINE, CODE_LINE):
                                self.assertTrue(
                                    any(compact(line) in compact(pane_text(screen, capture)) for capture in expanded_captures),
                                    f'expanded line was cut: {line!r}',
                                )
                            closed = step(screen, 'e')
                            captures.append(closed)
                            self.assertNotIn('You asked:', normal(pane_text(screen, closed)))
                            # Return to the top and sweep the closed cards one row at a time.
                            captures.append(step(screen, 'Home'))
                            captures.extend(scroll_to_end(screen))
                            marked = step(screen, 'm')
                            after_mark = [marked, step(screen, 'Home'), *scroll_to_end(screen)]
                            captures.extend(after_mark)
                            self.assertNotIn('● new', '\n'.join(pane_text(screen, capture) for capture in after_mark))
                            if fixture == 'S':
                                if width >= 60:
                                    self.assertIn('answers: 1 waiting', normal(marked))
                                    self.assertNotRegex(marked, r'answers: [^\n]*\bnew\b')
                                self.assertTrue(any('7m ago' in normal(pane_text(screen, capture)) for capture in captures))
                                # Move to the newest seeded item #4 and expand it.
                                for _ in range(8):
                                    captures.append(step(screen, 'k'))
                                captures.append(step(screen, 'Home'))
                                long_card = [captures[-1], *scroll_to_end(screen)]
                                captures.extend(long_card[1:])
                                card_text = [compact(pane_text(screen, c)) for c in long_card]
                                self.assertFalse(any('Youasked:' in text for text in card_text))
                                question = compact(QUESTION_LONG)
                                for start in range(0, len(question), 20):
                                    fragment = question[start:start + 40]
                                    self.assertTrue(any(fragment in text for text in card_text), f'missing card text: {fragment!r}')
                                captures.append(step(screen, 'Home'))
                                long_expanded = [step(screen, 'e'), step(screen, 'Home'), *scroll_to_end(screen)]
                                captures.extend(long_expanded)
                                long_text = [compact(pane_text(screen, c)) for c in long_expanded]
                                self.assertFalse(any('Youasked:' in text for text in long_text))
                                self.assertTrue(any('LONGQUESTIONEND' in text for text in long_text))
                                question = compact(QUESTION_LONG)
                                for start in range(0, len(question), 20):
                                    fragment = question[start:start + 40]
                                    self.assertTrue(any(fragment in text for text in long_text), f'missing question text: {fragment!r}')
                                self.assertTrue(any('LONGANSWEREND' in text for text in long_text))
                            flattened = [normal(pane_text(screen, capture)) for capture in captures]
                            self.assertTrue(any('Waiting for the answer' in text for text in flattened))
                            if fixture == 'S':
                                rows = [row for capture in captures for row in screen.pane_rows(capture)]
                                joined = ' '.join(normal(row) for row in rows)
                                for line in QUESTION_LONG.split('\n')[:2]:
                                    self.assertIn(normal(line), joined)
                                self.assertTrue(any(re.match(r'^\s*[│ ]*Secondline\b', row) for row in rows))
                                self.assertTrue(any(re.match(r'^\s*[│ ]*Thirdline\b', row) for row in rows))
                            if fixture == 'R':
                                self.assertFalse(any(re.search(r'\b(?:answered )?\d+[mhd] ago\b', text) for text in flattened))
                            self.assertTrue(any('Update' in text and 'UPDATECHECK' in text for text in flattened))
                            cards = list(visible_cards(screen, captures))
                            for pair, item in zip(pairs, expectations(pairs)):
                                if pair[0] == QUESTION_LONG:
                                    continue  # The long card is checked across the capture sweep above.
                                for expected_text in [item['q'], *item['g']]:
                                    self.assertTrue(any(normal(expected_text) in text for text in flattened), f'missing {expected_text!r}')
                                answer_line = item['g'][0] if item['g'] else 'Waiting for the answer'
                                self.assertTrue(any(
                                    normal(item['q']) in text and normal(answer_line) in text for text in cards
                                ), f'no matching card for {item["q"]!r}')
                            self.assertFalse(any('…' in row for capture in captures for row in screen.pane_rows(capture)))
                        finally:
                            screen.close()


if __name__ == '__main__':
    unittest.main()
