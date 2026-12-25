<div align="center">

<img src="public/icon.svg" width="88" alt="">

# ButWhy

**Ask "but why?" anywhere in an AI answer, without derailing the chat.**

Select the part that puzzles you and ask right there. The side question gets its own thread,<br>
the main chat stays exactly where it was. Works with Claude and ChatGPT, on your own machine.

[Install](#install) · [How it works](#how-it-works) · [Privacy](#privacy-and-safety) · [Türkçe](#türkçe)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="An answer about square waves with an interactive chart. A side question about odd harmonics is open next to it.">
</picture>

## Why

You are reading a good explanation and one sentence doesn't click. Ask about it and the chat wanders off. Don't ask and you keep reading with a gap. ButWhy gives that question a place of its own.

- **Ask in place.** Select any passage and type, or tap *Explain it simply*, *Give an example* or *But why?* You don't have to wait for the answer to finish.
- **Go as deep as you like.** Select text inside a side answer to open another level. Each level knows the ones above it.
- **Learn by doing.** When trying something teaches more than reading, the answer includes a small interactive example.
- **Mix models.** Read an answer from ChatGPT and ask Claude about it, or the other way round.
- **Pick up where you left off.** Highlights, side questions and your reading position are still there tomorrow.
- **Read comfortably.** Math, code and tables, light and dark themes, English and Turkish.

<img src="docs/ask.png" alt="A selected phrase with a small popup asking: But why only the odd ones?">

## Install

You need [Node.js](https://nodejs.org) 22 or newer on macOS or Linux (on Windows, use WSL), and at least one of these command line tools, signed in:

| For | Tool | Sign in |
|---|---|---|
| Claude | [Claude Code](https://code.claude.com/docs) | `claude auth login` |
| ChatGPT | [Codex CLI](https://developers.openai.com/codex) | `codex login` |

Try it without installing:

```bash
npx @yyamak/butwhy
```

Or install it and start it any time with `butwhy`:

```bash
npm install -g @yyamak/butwhy
butwhy
```

Your browser opens at http://localhost:6161.

## Options

| Option | Environment | Default | |
|---|---|---|---|
| `--port` | `PORT` | `6161` | Port to listen on |
| `--data` | `BUTWHY_DATA` | `~/.butwhy` | Where chats are stored |
| `--no-open` | | | Don't open the browser |
| | `BUTWHY_USE_API_KEY=1` | off | Let the tools use API keys from your environment, such as `ANTHROPIC_API_KEY` |
| | `CLAUDE_CONFIG_DIR` | `~/.claude` | Which Claude Code profile to use |

## How it works

ButWhy is a small local server that runs the `claude` and `codex` commands you already have. It never sees your password or tokens.

Every answer is saved as its own copy of the conversation. A side question forks from the exact answer you selected, so it has the full context and nothing flows back into the main chat:

```mermaid
flowchart LR
  Q1[Question] --> A1[Answer] --> Q2[Next question] --> A2[Answer]
  A1 -. "select + ask" .-> S1[Side answer]
  S1 -. "select + ask" .-> S2[Deeper answer]
```

If you switch between Claude and ChatGPT, or a tool has cleaned up an old session, ButWhy sends the earlier conversation along as text instead.

## Privacy and safety

- Chats are plain JSON files on your computer. Your questions go to Anthropic or OpenAI through their own tools, and nowhere else.
- The server only listens on `127.0.0.1` and rejects requests from other websites.
- The models get no access to your files, shell or connected apps such as Gmail.
- Interactive examples are code written by a model. They run in a sandbox that cannot reach the network, your chats or the rest of the page.

## Accounts and usage

Questions count towards the limits of the account you are signed in with. Side questions carry the conversation above them, so long chats use more.

ButWhy is meant for personal use with your own account. Anthropic does not let third-party apps offer Claude.ai login, and ButWhy doesn't: you sign in to the official tool yourself. Please check the [Claude Code terms](https://code.claude.com/docs/en/legal-and-compliance) and [OpenAI's terms](https://openai.com/policies/) for your situation, or use an API key.

ButWhy is an independent project, not affiliated with Anthropic or OpenAI.

## Development

```bash
git clone https://github.com/yamak/butwhy.git
cd butwhy
npm install
git config core.hooksPath .githooks
npm run dev
npm test
```

The `git config` line turns on a check that stops a commit containing keys or private files. The same check runs on GitHub and before publishing to npm.

There is no build step: `server/` is plain Node.js and `public/` is plain JavaScript and CSS. To add a language, add its texts to `public/i18n.js`. The ChatGPT side uses `codex app-server`, which is still experimental, so a Codex update may need changes in `server/providers/codex.js`.

## Türkçe

ButWhy, Claude veya ChatGPT'nin cevabını okurken takıldığın yeri seçip orada soru sormanı sağlar. Yan soru kendi dalında ilerler, ana sohbet bölünmez. Yan cevabın içinden de yeni bir yan soru açabilirsin.

Node.js 22+ ile `claude` veya `codex` komutlarından birinde oturum açık olmalı. Ardından:

```bash
npx @yyamak/butwhy
```

Arayüz tarayıcının diline göre Türkçe açılır. Dili sol alttaki **TR / EN** düğmesinden değiştirebilirsin.

## License

[MIT](LICENSE)
