# My Answers

My Answers keeps the current Claude Code session’s questions, replies and updates in a small terminal pane. Find an earlier answer without scrolling through the conversation. Expand a question to read its reply history.

![My Answers pane with two fictional questions and one pending question](docs/panel.png)

## Install

Use a Claude Code CLI with support for mods and function hooks. Tested with Claude Code 2.1.358. Run these commands in your terminal, then start a new Claude Code session.

```sh
claude plugin marketplace add Aragorn2046/my-answers
claude plugin install my-answers@my-answers
```

The pane opens automatically. Use `/my-answers` to open it yourself. For the dock layout, set `"tui": "fullscreen"` in Claude Code’s settings.

Click the pane to focus it. Use `j` and `k` to move, `e` to expand the selected reply, `m` to mark all replies seen and `Esc` to return to the prompt.

## Hide it

Choose **Hide** to close the pane for the current session. It stays hidden when you return to the same session ID in the running Claude Code process. Use `/my-answers` to reopen it. To keep it closed by default in future sessions, set this option in your Claude Code settings and restart.

```json
{
  "pluginConfigs": {
    "my-answers@my-answers": {
      "options": { "openOnStart": false }
    }
  }
}
```

## Local storage and privacy

The mod keeps its data on your machine, makes its summaries locally and adds no network requests or telemetry. Claude Code still handles your normal conversation as usual. Anyone who can access your local store or screen may see conversation content.

The mod limits each saved session to 1 MB and targets 3.5 MB across session records, including a 64 KB reserve. The host’s 4 MB store limit includes bookkeeping. The mod keeps up to six saved replies per question, limits saved summaries, shortens long replies and answered questions, and may omit older answered items from the saved copy.

Waiting and interrupted questions keep their full text when it fits. If the record still exceeds 1 MB after normal compaction, the mod can save a preview of a question over 4,000 characters and restore the full text from a matching transcript. When the store is tight, it can remove records idle for at least 30 days. If the remaining data cannot fit within the limits, the prior saved record remains and the pane shows a save warning.

If the transcript is temporarily unavailable when loading a saved session, the pane shows the saved copy. Capture pauses until the pane can recover the session from the transcript.
On Windows, replay shows reports only in the terminal.

## Remove it and its data

```sh
claude plugin uninstall my-answers@my-answers
```

To remove any remaining saved data, close all Claude Code sessions and delete only the JSON file whose name starts with `my-answers_my-answers-` in the Claude Code configuration directory’s `plugins/store` folder. This is usually `~/.claude/plugins/store`. Claude Code keeps its original conversations separately under `projects`. If you also want to remove those copies, delete the relevant conversations separately. The mod can rebuild answers from a remaining conversation if you reinstall it.

## Test from source

Run both suites from the repository root. The first uses Bun. The second uses Claude Code’s local mod test kit.

```sh
bun test .
claude plugin test --file tests/register.test.tsx .
```

Independent community software by Aragorn2046. [MIT license](LICENSE).
