<div align="center">

<img src="public/icon.svg" width="88" alt="">

# ButWhy

**Ask "but why?" anywhere in an AI answer, without derailing the chat.**

Select the part that puzzles you and ask right there. The side question gets its own thread,<br>
the main chat stays exactly where it was. Works with Claude and ChatGPT, on your own machine.

[Install](#install) · [Attach a folder](#attach-a-folder) · [How it works](#how-it-works) · [Privacy](#privacy-and-safety) · [Türkçe](#türkçe)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dark.png">
  <img src="docs/light.png" alt="An answer about square waves with an interactive chart. A side question about odd harmonics is open next to it.">
</picture>

## Why

You are reading a good explanation and one sentence doesn't click. Ask about it and the chat wanders off. Don't ask and you keep reading with a gap. ButWhy gives that question a place of its own.

- **Ask in place.** Select any passage and type, or tap *Explain it simply*, *Give an example* or *But why?* You don't have to wait for the answer to finish.
- **Go as deep as you like.** Select text inside a side answer to open another level. Each level knows the ones above it.
- **Highlight.** Mark a passage without asking anything. Side questions and highlights show up in color on the scrollbar; click one to go there.
- **Learn by doing.** When trying something teaches more than reading, the answer includes a small interactive example.
- **Work on real files.** Attach a folder to a chat: the AI reads your notes and code, writes examples into it, and you run them.
- **See where you are.** The steps of the topic stay in view next to the chat, with the one you are at now. Rename, add or remove steps as you like, or turn *Progress* off. With a folder attached, *Prepare a plan for the folder* works out the whole way from your notes and saves it as a checklist in `.butwhy/progress.md`, which every chat in that folder shares. Nothing is written there until you ask.
- **Choose how hard it thinks.** Set the thinking level in the model menu. Side questions follow the main chat until you pick another.
- **Watch your limits.** See how much of your Claude and ChatGPT limits is used, with a warning before you run out.
- **Mix models.** Read an answer from ChatGPT and ask Claude about it, or the other way round.
- **Pick up where you left off.** Highlights, side questions and your reading position are still there tomorrow.
- **Keep chats in order.** Rename them and collect them in groups; drag a chat onto a group to move it.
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

## Attach a folder

Click **Attach a folder** under the question box and pick one, for example a course you are working through. The AI can then list, search, read, create and edit files there. You run the code and tell it what happened, or turn on the terminal. An `AGENTS.md` or `CLAUDE.md` in the folder is followed as guidance, so you can describe how you like to be taught. Each answer shows which files it read or changed, and images from the folder, such as a plot your script saved, appear inside the answer.

Both can search a PDF and read the pages that matter, which needs `pdftotext` from Poppler (`apt install poppler-utils` or `brew install poppler`). Scanned pages without text can only be read by Claude.

## Let it run commands

With a folder attached, **Terminal** lets the AI run commands there. It is off by default and set for each chat:

- **Ask before every command:** you see the command and allow or decline it.
- **Run without asking:** for work you would trust to a script.

Commands start in the folder but run with all of your own permissions, so they can reach other files and the network. Read them before you allow them. Stopping the answer stops the command too, and its output stays under the answer. Attaching another folder turns the terminal off again.

## Search the web

Web search is off until you turn on **Search the web** for a chat. The AI then searches when it needs something recent or exact, links its sources, and the answer shows what it searched for.

## Import a chat

**Import from Claude Code or Codex**, below the chat list, shows the chats those tools saved on this computer. Pick one to copy its questions and final answers, then read it with side questions or continue it. The folder it was working in is attached if it still exists. The original is not changed. When you attach a folder that has such chats, ButWhy offers to show them.

Tool output and remarks between steps are left out. Your first new question sends the copied conversation along as text, so a long one uses more of your limits; beyond about 300,000 characters the oldest part is dropped.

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
- The models get no access to connected apps such as Gmail, none to your files unless you attach a folder, and none to your shell unless you turn on the terminal for a chat. A command you allow is not limited to the folder.
- Web search is off by default. When you turn it on, searches go out through Anthropic or OpenAI. With a folder attached as well, a search could contain something from your files, although the AI is told not to do that.
- An attached folder can be read and changed by the model, side questions included, without asking you each time. What it reads goes to Anthropic or OpenAI. With the terminal off, files outside the folder stay out of reach, also through links, and so do changes to `.git`. Keep a folder you care about in Git so you can review and undo changes.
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

The `git config` line turns on a check that stops a commit containing keys, private files, or your own home folder, user name or Git email. The check for keys and private files also runs on GitHub and before publishing to npm.

There is no build step: `server/` is plain Node.js and `public/` is plain JavaScript and CSS. To add a language, add its texts to `public/i18n.js`. The ChatGPT side uses `codex app-server`, which is still experimental, so a Codex update may need changes in `server/providers/codex.js`.

## Türkçe

ButWhy, Claude veya ChatGPT'nin cevabını okurken takıldığın yeri seçip orada soru sormanı sağlar. Yan soru kendi dalında ilerler, ana sohbet bölünmez. Yan cevabın içinden de yeni bir yan soru açabilirsin. Seçtiğin yeri soru sormadan **Vurgula** ile işaretleyebilirsin. Yan sorular ve vurgular kaydırma çubuğunda renkli görünür, tıklayınca oraya gidersin.

Soru kutusunun altındaki **Klasör bağla** ile bilgisayarındaki bir klasörü sohbete bağlayabilirsin. Yapay zekâ oradaki dosyaları okur, düzenler ve örnek kod yazar; kodu sen çalıştırırsın ya da **Terminal** düğmesiyle ona izin verirsin (varsayılan olarak kapalı, istersen her komutta sorar). Klasörde `AGENTS.md` veya `CLAUDE.md` varsa ona uyar. Klasördeki görseller cevabın içinde görünür, PDF'lerde arama yapılabilir (`poppler-utils` gerekir). Güncel bilgi gerektiğinde **Web'de ara** düğmesini açabilirsin.

Sohbet listesinin altındaki **Claude Code veya Codex'ten taşı** ile bu bilgisayardaki eski sohbetlerini kopyalayıp kaldığın yerden devam edebilirsin. Listede bir sohbetin **⋯** menüsünden adını değiştirebilir, onu bir gruba taşıyabilir ya da sürükleyip gruba bırakabilirsin.

Konunun adımları ve şu an hangisinde olduğun sohbetin yanında görünür; adımları değiştirebilir, **İlerleme** düğmesiyle kapatabilirsin. Klasör bağlıysa **Klasör planını hazırla** düğmesi bütün yolu notlarından çıkarıp `.butwhy/progress.md` dosyasına kaydeder; o klasördeki bütün sohbetler bu planı paylaşır. Sen istemeden oraya bir şey yazılmaz.

Düşünme seviyesini model menüsünden seçebilirsin; yan sorular, sen değiştirmedikçe ana sohbetin seviyesini kullanır. Sol alttaki **Claude / ChatGPT** yazısına tıklayınca limitlerinin ne kadarının dolduğunu görürsün.

Node.js 22+ ile `claude` veya `codex` komutlarından birinde oturum açık olmalı. Ardından:

```bash
npx @yyamak/butwhy
```

Arayüz tarayıcının diline göre Türkçe açılır. Dili sol alttaki **TR / EN** düğmesinden değiştirebilirsin.

## License

[MIT](LICENSE)
