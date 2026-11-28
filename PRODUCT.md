# Product

<!-- impeccable:product-schema 1 -->

> Inferred from the task card, the README and the Agent 007 docs (no interview: the job board asks agents to assume rather than ask). Inferred facts are marked *(inferred)*.

## Platform

web

## Stack

Plain HTML, CSS and ES modules, no framework and no build step, in front of Star Quest's own Node server (`server/`: Express, `ws`, `node-pty`). `npm start` runs it standalone; it runs Vega, a long-running Claude Code session in a pty, with an MCP server for its tools (`notify_user`, `post_note`, `show_email_draft` and the rest docs/ARCHITECTURE.md lists) and Claude Code hooks that hand its turns to the server (`server/turns.js`: in a turn the user started, its tool calls are Home's status and its closing message is the reply; `tell_user` is for turns the user didn't start), and wakes it for an operating cycle every 30 minutes, every 3 while its quests move (`server/wake.js`). [Agent 007](https://github.com/bill10/agent-007) is the reference the backend is ported from, page by page, never a dependency. The pages talk to the server over a WebSocket through one adapter, `public/billion.js`, in the protocol of Agent 007's Vega tab. Tests are `node:test` against the real server with a scripted Vega (`test/fake-billion.js`). docs/ARCHITECTURE.md has what was ported from where and the plan for later pages.

Built so far: Home (`public/index.html`, `home.js`), the Bulletin (`public/bulletin.html`, `bulletin.js`, on `server/bulletin.js`), Quests (`public/quests.html`, `quests.js`, on `server/quests.js`), Party (`public/party.html`, `party.js`, on `server/screen.js`) and the Backpack (`public/backpack.html`, `backpack.js`, on `server/backpack.js` and `server/keys.js`), and Skills (`public/skills.html`, `skills.js`, on `server/skills.js`), and Money in the Backpack (the Purse and Financial accounts, `public/purse.js` and `money.css`, on `server/money/`), which reuse the mocks' `mock.css` and `mock.js`, served from `docs/mocks/`. Every menu screen is live; the Bulletin flow and Voice are still the mocks. The mocks themselves (`docs/mocks/`) remain the spec: plain HTML/CSS with a little JS for the typewriter, number keys, the Read switch, the evidence page's beats, the two scripted flows (`flow.js`) and the game menu's keys.

## Users

One user running a software operation through an always-on manager agent: a solo builder who has more projects than attention *(inferred)*. They come back twice a day for the bulletin (everything open, at a glance) and drop in between, on desktop and from a phone, to give a goal or answer a question.

## Product Purpose

Star Quest is a standalone app with a game UI, modelled on Agent 007. Under the hood it runs (or, page by page, will run) agent terminals: a manager agent, workers on job cards, worktrees, PRs, briefings. On screen there is only Vega, and talking to Vega looks like talking to a character in an RPG. Success: the user gets decisions made and work moving by talking to one character, and never needs to look at a board. Every agent's terminal is one click away on Party when they want it, never required.

## Positioning

Agent orchestrators show you the machinery. This one shows a person-shaped colleague and keeps the machinery behind them.

## Operating Context

Short, frequent visits. The user reads the bulletin over coffee, taps an answer on a phone, or talks hands-free. Many decisions are consequential (merges that deploy, money, access), so every line must be read correctly the first time.

## Capabilities and Constraints

What the UI must carry from Agent 007's Vega tab:

- The user's chat with Vega, with a status line ("what Vega is doing now") and a live step log with a timer on the current step, under a pending message.
- Vega's dialog box is speech, a paragraph at a time. One status, in one place: while Vega works, the box shows a short status, set apart from speech: On it… while nothing more specific is known, then the step itself in Vega's own voice, first person and present tense ("Fixing the expired session check… (step 4 of 6)"), never "Vega is…". Nothing repeats it over the paper: there is no caption strip, and the evidence area holds only the papers (quest card, the “What I’m doing” sheet with its live row and timer, CI, diff). What happened (a merge, a card move, a log that didn't load) Vega says in the box, or it is on the relevant paper. The box shows a status only while a message of yours waits for its reply; work Vega does on its own (a cycle, a review) is on the “What I’m doing” sheet and never changes the box, and what it says then waits behind the reply you are reading, with Next. A usage limit's pause is a row on that sheet, never in place of Vega's words.
- Messages sent while Vega works queue up as chips just above the input, flush right with the dialog box over the Send button like outgoing chat bubbles (about 420px wide at most; full width on a phone), oldest first, with a count. The stack holds about three (two lines each, a click opens one in full) and scrolls past that, with +N more, so it never pushes Vega's box or the input off the screen. Until Vega picks one up the user can edit or withdraw it. At a stopping point Vega answers them in order, one reply each, and an answered note leaves the queue.
- A page of Vega's box holds a paragraph (three to five sentences); longer replies page in the box at sentences and never grow it, and on a phone the box scrolls instead. Enter does two jobs: with the input empty, Enter (or Space, or a click outside the input) shows Vega's next page; with text, Enter sends and Shift+Enter is a new line, and sending skips the rest of Vega's message (the Log keeps it). A reply with a table, image, code block or long list keeps a short spoken line and puts the rich part on paper (it reads like a letter). The user's input grows to six lines (four on a phone) then scrolls; a long sent message shows its first lines with Show all, and its markdown renders on paper too. Rich content renders from a safe subset; everything else is escaped.
- The Log is paper like any other evidence: Vega steps aside and it takes the paper's place, every message oldest first, in full, opened scrolled to the bottom so the newest is in view.
- The Bulletin: one place collecting everything Vega has asked or told the user that is still open, so nothing is buried in the chat. Every question and note is also said in chat when Vega makes it; the Bulletin lists them by project until answered or cleared with Done (or by typing `1d`). Notes are what needs no answer but is worth finding again (the email digest, the evening picks, a reminder). Each run of Vega's Daily routine (morning, afternoon and night by default) releases it as the Morning, Afternoon or Evening Bulletin (or at fixed times, if the user set them): a short brief on top, what was answered folded into the past, what came since marked new.
- Questions with one-tap choices, the recommended one marked, plus reply in your own words, Dismiss, and Undo for a minute after answering.
- Talk to Vega (voice): Listening, Thinking, Speaking, Muted, Disconnected; Mute and End.
- Read aloud and attachments.
- Workers, job cards and PRs exist under the hood. On the game screen the user sees only Vega, and a PR may be named in a line.
- Navigation is a game's menu, on every screen. Home (the chat stage) is the game itself; the rest are menu screens, each Agent 007 concept in the game's own form, never as a web table or a board:

| Menu | Key | Agent 007 | On screen |
| --- | --- | --- | --- |
| Home | Esc or H | Chat with Vega | The stage: Vega, the dialog box, the evidence. Voice is part of it |
| Bulletin | B | Briefings, the Waiting list | Every open question and note on paper, by project, under the latest brief (Morning, Afternoon or Evening Bulletin); past bulletins folded beside it, newest first. The Bulletin flow opens from here |
| Quests | Q | The job board | The board as a quest log: a Schedules strip above, then the board's three columns in its order, under its own names: To do, In progress (the worker and its step), Review (PR and checks, Vega is checking); finished quests are archived off the log behind one Finished quests link, as the board archives them to Finished jobs |
| Skills | K | Installed skill families | A skill book: each family a school, with what it lets workers do and its skills |
| Backpack | I | Attached files; credentials, keys, logins, connectors; with Finnamon installed, its money dashboard | Items (files) in inventory slots; Keys on a ring by name, scope and state, never a secret, with Vega asks before using where it does. With Finnamon installed, the Purse on top (your gold: net worth, and opened, what makes it up and its trend) and one Financial accounts key for every bank login |
| Party | P | Vega and the workers on current cards | A roster: Vega leads, with its portrait; each worker is a name, model, quest and step. A plate opens that agent's terminal, live, and takes your keys: for a dialog only you can answer. Vega's own is also on Home, the Terminal tool in its box (T) |

  Party is Vega's addition to the user's list (Home, Bulletin, Quests, Skills, Backpack): one page and one menu row, so it can be dropped by deleting both. A Map of projects is built but hidden for now, with no clear use yet (`docs/ARCHITECTURE.md`, *Map*).

- Money (the Finnamon package, in the Finance region, `docs/designs/money-v2.md`): read only, nothing in Star Quest can move money. Installing Finnamon on the Skills page asks for nothing and makes a locked money store on this computer (`~/.star-quest/money/`, Finnamon's own database, so one from another Mac fits straight in). Banks connect in the Backpack, through SimpleFIN Bridge, Plaid, or a statement file; each bank's secret sits in `money/secrets.toml` and never reaches a page, a log or Vega. The Purse counts your gold; budgets sit in its open band; alerts go to the Bulletin under project Money; questions go to Vega on Home, answered from its money tools (Vega's alone: workers never get them or the store). There is no Money tab. Removing a bank (any kind) keeps its history hidden or deletes it, and forgets its secret; Plaid is told so it stops billing. Uninstalling Finnamon keeps the data locked or deletes the whole folder; deleting doesn't tell Plaid unless the user ticks *Also disconnect my banks at Plaid*.

### Glossary

The backend's words stay in the backend; the UI only says the game's word.

| Agent 007 | Star Quest UI |
| --- | --- |
| chat | Home |
| briefing (twice daily), briefings | Bulletin (Morning Bulletin, Afternoon Bulletin); its scripted play is the Bulletin flow |
| job board, cards | Quests, with the board's own columns: To do, In progress, Review; finished jobs are the Finished quests link under them; schedules are the Schedules strip above them |
| skill families | Skills |
| attached files, credentials, connectors | Backpack (Items, Keys) |
| net worth, Finnamon's dashboard | the Purse (your gold), in the Backpack |
| bank logins: Plaid Items, SimpleFIN connections, banks by file | Financial accounts (one key; its list is the accounts modal) |
| manager and workers | Party |
| projects, repos | the project tag on a quest card (it filters Quests) |
| chat history | Log |

Never on screen: Talk (as a label), Journal, Briefing, Item (for a bank login; Items are files), Money tab. "Letter" describes how a rich reply looks (paper) and is never a menu item or a screen title.

## Brand Commitments

Name: Star Quest. The character's name is Vega; Agent 007's docs call Vega "it". Visual lineage: a character-select game UI. Game vocabulary (bulletin, clear, log, quest, party, backpack) is part of the voice. Whose move it is is shown the way an RPG shows it, never written out. No logo exists.

## Evidence on Hand

No users or testimonials; never fabricate them. All content in the mocks is sample data.

## Product Principles

1. Only Vega on the game screen. If a feature needs a second character or a board, it speaks through Vega there, or it is a menu screen in the game's own form (a quest log, a roster) where a worker is a name and never a figure.
2. The game is in structure, motion and vocabulary. Words that decide things stay plainly readable.
3. Never a spinner: Vega is always doing something visible, in the world, with real step text. Vega is an LLM, so it takes seconds to think and minutes to work; the UI shows that honestly instead of pretending to be instant.
4. Consequences before the tap: a choice says what it does.

## Accessibility & Inclusion

WCAG AA contrast, keyboard-reachable with number keys for choices, real text (no images of text), 44px touch targets on phones, reduced motion gives the authored final state.
