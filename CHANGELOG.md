# Changelog

## 0.6.5

- The standalone public marketplace uses `my-answers`. The plugin installs as `my-answers@my-answers`.
- The pane illustration and test fixtures use fictional examples.

## 0.6.4

- Saving is light again on a machine with many sessions: a save uses one small index while the store is below its target; above the target, or without an index, it reads every session's metadata.
- A session without questions no longer leaves an empty record. Empty records from older versions stay where they are.

## 0.6.3

- Answered questions over 4,000 characters are stored as their first 160 characters plus a fingerprint, as very long answers already are. The live pane keeps the full text. It returns from the conversation when the session is opened again. It cannot return after a compaction, or when Claude Code stored the message differently, as it can for a prompt typed during a running turn. The pane then shows the first 160 characters and the answer.

## 0.6.2

- Open by default: My answers opens at session start and again at the first prompt after /clear or a resume; a hide lasts for the current session only.
- Downgrading to 0.6.1 forgets hide choices made in 0.6.2.

## 0.6.1

- Open My answers automatically at session start without taking prompt focus. Set `openOnStart` to false to disable this behavior.
- Keep the pane hidden after you hide it, including on resume or reload. Use `/my-answers` to reopen it.
- Open existing 0.6.0 sessions normally. Do not open automatically if session state cannot load.
