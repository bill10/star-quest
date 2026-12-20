# Money v2: a Finance skill, one Financial accounts key and an expandable purse in the Backpack

Status: **built, M0–M12** (20 Nov 2026; see the *Status* column of the build order); only *Fetch it with me* is left, as a later quest. This was written as a design and plan, before anything was built. Quest of 20 Nov 2026, **revised as v2.1 the same day** (see *What changed in v2.1*), **and extended as v2.2** (see *What v2.2 adds*: budgets, ledger rows that open, things you own or owe by hand, banks by file). **Revised again as v2.3 on 20 Nov** for your new direction: the money store *is* Finnamon's database, with its migrations copied unchanged and its data operations ported, so a `finnamon.db` copied from your other Mac opens as it is (see *Engine*, *The store*, *Port map* and *Moving from Finnamon on another computer*; the build order is rewritten). It replaces the first design (branch `quest/money-sub-app-finnamon-inside-star-quest`, `docs/designs/money-subapp.md`), which put Finnamon's dashboard in a new Money tab. This plan keeps that design's security work: the worker ban, keeping secrets away from the model, and alerts on the Bulletin. Everything else is new.

Mocks are in `docs/mocks/money-v2-*.html`, using `mock.css` plus `money-v2.css` (and `money-v2-2.css` for v2.2). Screenshots are in `docs/mocks/screenshots/money-v2-*.png`, made by `money_v2_shots.mjs`. Every bank, name and number in them is made up: 38 accounts across 15 banks (checking and savings, 9 credit cards, brokerage, IRAs, 401(k)s, HSAs, a 529, a mortgage, a car loan, a home estimate), with 2 banks needing a new login and 3 accounts hidden.

## What changed in v2.1

You said one pouch per account is too many: you have dozens of accounts. So:
- **The purse expands.** Closed (the default) it is one slim plate: the coin, your net worth, the change since the 1st. Open, it is the top band of Finnamon's dashboard redrawn in Star Quest's dress: net worth large, a ledger of Cash, Investments, Property and Liabilities with each one's share, and a net worth trend with 3M / 6M / 1Y. Each browser remembers open or closed.
- **One key for every bank.** The Keys ring holds a single **Financial accounts** key ("15 banks, 38 accounts · synced 07:40", *2 need you*). Clicking it opens an **accounts modal** like Finnamon's Accounts window: banks as collapsible groups, *Expand all*, search, banks needing a new login first with *Reconnect*, *Add a bank* in its header, and hide-an-account behind *N hidden*.
- **Pouches are gone.** An account's detail (30 days, transactions, facts) now opens from its row in the modal.
- The earlier "pouches by kind" revision is dropped.

## What v2.2 adds

You asked four things after v2.1: can I see budgets, can the ledger rows open, can I add a house or a car or a family loan, and what about a bank nobody supports (a bank no aggregator reaches). Each one below is what Vega told you, drawn. **Everything in v2.1 stays as it was**: the expandable purse, the one Financial accounts key and the accounts modal. The only rename is *Add a bank*, which is now **Add an account**, because a car isn't a bank.

v2.2's mocks are in the same `money-v2-backpack.html` and `money-v2-bulletin.html`, with their styles in a new `money-v2-2.css` (loaded after `money-v2.css`). The made-up data grew to 43 accounts: 16 banks (one of them **Coral Bank**, by file, standing in for a bank no aggregator reaches) plus 4 things you own or owe by hand. So net worth in every screenshot, the v2.1 ones included, is now $1,110,790, and the key reads *16 banks, 43 accounts*. Every v2.1 screenshot was re-taken so the numbers agree.

| | Screenshot (in `docs/mocks/screenshots/`) | Deep link on `money-v2-backpack.html` |
| --- | --- | --- |
| The purse, open, with the budgets strip | `money-v2-purse-budgets.png`, `money-v2-purse-budgets-phone.png` | `?purse=open` |
| All budgets, and Manage | `money-v2-budgets.png`, `money-v2-budgets-manage.png` (a budget's picker open), `money-v2-budgets-manage-add.png` (new budget, Uncategorized), `money-v2-budgets-phone.png` | `?budgets=1`, `?budgets=manage` |
| A ledger row: Cash | `money-v2-ledger-cash.png`, `money-v2-ledger-cash-pick.png` (category picker open), `money-v2-ledger-phone.png` | `?ledger=cash`, `&pick=3` |
| A ledger row: Property | `money-v2-ledger-property.png` | `?ledger=prop` |
| Add an account, five choices | `money-v2-add-pick.png` (re-taken) | `?add=pick` |
| Something you own or owe | `money-v2-add-byhand.png` | `?add=byhand` |
| The accounts modal's By file and By hand groups | `money-v2-accounts-byhand-file.png` (with the pencil's editor open on the car) | `?accounts=1&open=coral,byhand&edit=car-estimate` |
| Importing a file | `money-v2-import-file.png`, `money-v2-import-match.png`, `money-v2-import-preview.png`, `money-v2-import-done.png` | `?accounts=1&import=file` (then `match`, `preview`, `done`) |
| The Bulletin's two new notes | `money-v2-bulletin.png` (re-taken) | `money-v2-bulletin.html` |

### 13. Budgets in the open purse

(`?purse=open`, `purse-budgets.png`, `purse-budgets-phone.png`.) Under the net worth ledger and the trend, across the whole band, a strip: **Budgets, month to date**, with *November · day 20 of 30* in mono and **All budgets** at the right. Finnamon's budgets panel is the reference, in Star Quest's dress.
- **Overall** first: *$1,357 of $2,210*, the figure in the display face, then a bar, then *61% used · $853 left · 10 days to go*. The bar is the accent for what's spent and the bare track for what's left. A thin ink tick marks an even pace (day 20 of 30 is 67%), so "ahead or behind" reads without a word.
- **Only the budgets that are over or close**, at most four, each with a small bar: *Shopping $684 / $600*, *Subscriptions $88 / $95*, *Eating out $402 / $450*. "Close" means 85% or more.
- **Over a limit is hatched.** The bar fills with the hatch, the part past the limit is marked with a heavier hatch and an ink edge, and the line under it says *$84 over · 114%* with the small hatched block. Never red, never a minus.
- Under Overall: *5 more on track · Uncategorized (14)*. Uncategorized opens the Cash list filtered to the rows with no category.
- At 1000px the strip stacks under the ledger; on a phone each budget takes a full row.
- Hide amounts covers it: the sums go to `$••••`, the bars keep their length but fade.

### 14. All budgets, and Manage

(`?budgets=1`, `?budgets=manage`, `budgets.png`, `budgets-manage.png`, `budgets-manage-add.png`, `budgets-phone.png`.) **All budgets** opens a plate dialog with a plain tag, **Budgets**, like the accounts modal (a list, not Vega speaking).
- **Reading:** *November, month to date · day 20 of 30 · 10 days to go*, the Overall bar with its pace tick, then every budget sorted by how used it is. Each row: name, *$684 of $600*, a line saying what it counts when the name doesn't (*6 merchants: Streamly, Tunewave, …*; *Coffee shops, and Blue Door Café before 11:00*), the bar, and *$48 left · 89%* (or *$84 over*) with the biggest merchants this month.
- **Uncategorized (14)** at the foot, with its sum: those charges count toward no budget. Most came in with Coral Bank's file. It opens the Cash list filtered to them.
- **Manage** (the button turns into **Done**) makes each row editable: the name and what it counts; a pencil, **What it counts**, that opens a picker of categories and the merchants you've paid, as chips you tick; the monthly limit in a small `$ 600 a month` box; and **Remove**. Below them, **Add a budget**: a name, *Pick categories or merchants*, a limit, **Add**. So a budget can be one category, several, or a set of merchants with no category of their own, like subscriptions.
- One rule from Finnamon, said in the picker: **a charge two budgets both count is counted once in Overall.**
- Changes save as you make them. A new limit counts from the 1st of this month. Removing a budget keeps its history. Vega can suggest limits from three months of spending if asked on Home.

**The over-budget alert** is a Bulletin **Note** under Money, not a question (`bulletin.png`, item 5): *Shopping is $84 over its $600 for November, with 10 days to go: $684 so far, mostly Parcelhub ($268), Linen & Co. ($171) and Paperleaf Books ($112).* Vega adds what it knows (the $842 TV is under Electronics, which has no budget) and that it won't mention Shopping again this month. One note per budget per month, when it first goes over. It comes from Finnamon's `budget_pace` rule.

### 15. Ledger rows open their accounts and transactions

(`?ledger=cash`, `ledger-cash.png`, `ledger-cash-pick.png`, `ledger-phone.png`.) **Cash**, **Investments**, **Property** and **Liabilities** in the open purse are now buttons (a small chevron after the name, the accent underline on hover). Each opens a plate dialog named for the row:
- **The summary line:** *$126,883 across 13 accounts · 8% of what you own*.
- **Left, the accounts**, grouped by type with a subtotal per type (*Checking · 5 accounts · $19,103*, *Savings*, *Money market*, *CD*), each account with its bank, `···last 4`, and balance. A bank needing a new login says *last balance 18 Nov*; a By file account carries the dashed **By file** tag. An account opens its v2.1 detail view.
- **Right, the recent transactions across those accounts**, newest first: date, merchant, the account's `···last 4`, the category, the amount (money in in bold with a plus, money out with a minus, as in the detail view). A line under them says *Showing 15 of 1,382 this year. Search reaches all of them* and offers *Ask Vega about these*.
- **Search** at the top: merchant, category, amount or last 4.
- **A category picker on every row.** The category is a small button; it opens a list with a search box, a tick on the current one, and a box ticked by default, **Every Blue Door Café charge, from now on**, which writes a merchant rule instead of a one-off. The picker says what it does to budgets (*moves it out of Coffee*). An uncategorized row has a dashed, italic button.
- Liabilities uses the same layout: cards, the mortgage, the car loan and the loan from Aunt Rosa, with card charges as the transactions; the subtotal reads *owed*.
- On a phone the accounts come first, then the transactions, each row stacking the last 4 and the category under the merchant.

### 16. Property, and things you own or owe by hand

(`?ledger=prop`, `ledger-property.png`; `?add=pick`, `?add=byhand`, `add-pick.png`, `add-byhand.png`; `accounts-byhand-file.png`.)

**Property in the ledger is the sum of your by-hand assets**, with an (i) mark that says *Your estimate, set by hand*: the home, the car, other property. Clicking it opens **Property**: the things you own, grouped by kind with subtotals, each with *you set it 1 Nov · Two sales on our street, Oct*, its first value (*first $588,000 in Nov 2023 · 5 values*), a value-history line (one dot per value you gave, the last in the accent), the value, and a pencil. There are no transactions: a thing you own has a value, not a statement. **Add something you own** sits in the header.

**Add an account** gets a fifth choice, dashed so it reads as a different kind of thing: **Something you own or owe** (*A home, a car, a loan from family, cash at home: anything no bank reports*), *Free · by hand*. Its form, which Vega leads:
- **What is it?** Five cards: *A home*, *A car*, *Other property*, *A loan someone holds*, *Cash*.
- **Name**, **Value today** (*roughly is fine*), and an optional **Note** (*where the number came from*).
- A line that says where it will count: a home, a car or other property in **Property**, *your estimate*; cash in **Cash**; a loan someone holds in **Liabilities**, *owed*. And how much net worth moves.
- The lock line: no login and no secret, it lands under **By hand**, nothing about it leaves this machine.

**In the accounts modal**, after the banks, two labelled groups:
- **By file** (see 17).
- **By hand**: *Things you own or owe · 4 things · $657,700* (net of the loan), *values you set*. Each row has its kind, *you set it 14 Nov*, a small value-history line, the value, and a **pencil** (*Update*) where the eye-off would be. The pencil opens an editor under the row: *New value today* (with *was $14,500, set 14 Nov*), a note, **Save the value**, *Remove it…*, and every past value in a row. The group's foot: *Your estimates. The pencil sets a new value; I ask once a year (next 1 Nov 2027). · Add something you own or owe*.

**The yearly reminder** is a Bulletin note, not drawn in the mocks. On the anniversary of each value (grouped, so one note covers everything due that week), under **Money**:

> **Note · Update your values?** It's been a year since you set the home ($640,000) and the sailboat ($9,200). Still about right? Open Property to change either, or tell me "the house is about 655 now". If nothing's changed, clear this and I'll ask again next November.

It's a note, not a question, because there's no wrong answer and nothing goes stale in a way that harms you. A value older than 13 months gets *set 14 months ago* in Dim Ink in the lists.

### 17. Banks no service reaches, by file

(`?accounts=1&open=coral,byhand`, `accounts-byhand-file.png`; `?accounts=1&import=file|match|preview|done`, `import-*.png`.) The mocks use **Coral Bank** for such a bank. Neither SimpleFIN nor Plaid reaches every bank, so option 4, *Import a file*, makes a bank that lives **By file**.
- **In the accounts modal** it sits in its own **By file** group after the linked banks: *Coral Bank · 2 accounts · $2,628*, with the dashed **By file** tag, *last imported 21 Oct · 30 days old* (the age in ink, since it's what matters) and **Import** where a linked bank would have *Reconnect*. The bank's foot names the remembered columns and offers *Import a file…* and *Remove this bank…*. The summary line adds *1 file to import*; the key's line reads *SimpleFIN Bridge, Plaid and 1 bank by file*. A By file account's detail says *Last imported 21 Oct, 30 days ago* and offers **Import a file**.
- **The import flow** is the Add an account plate's style (accent tag, Vega's line), titled *Import Coral Bank*, four steps:
  1. **Choose a file.** Drop or pick a CSV, OFX or QFX. It says which account the rows go to, the last file (*coral-statement-oct.csv, imported 21 Oct: 3 Sep to 20 Oct, 196 rows*), and that the columns are remembered. Any range is fine, even one that overlaps. The foot tells you where the download lives on the bank's site, and that Vega can fetch it in a browser while you're signed in.
  2. **Match columns** (CSV only, first time per bank). Each column of the file is a card: its header, a picker (*Date, Description, Amount, Money out, Money in, Balance, Ignore*) with Vega's guess already set, and its first three values. A switch says whether the file gives **one amount column** or **paid out and paid in, two columns**. A read-back line, *3 Oct, Harbourside Market, −$54.20, balance $3,912.75. Right way round?*, with **Flip in and out**. The date format is detected (*day/month/year*) and shown. **Remember these columns for Coral Bank** is ticked: next time a Coral CSV goes straight to the preview. OFX and QFX carry their own structure and skip this step.
  3. **Preview.** The counts, large: **212 new**, **18 already imported (skipped)**, **0 unreadable**. Then the rows newest first, with the skipped ones struck through and tagged *already in*, and gaps that say how many are folded. Below: the file's closing balance becomes the account's balance; 196 of the 212 get a category from the merchant names you've already sorted, 16 come in Uncategorized; alerts run on the new rows, but nothing older than 7 days raises one. **Import 212 rows**.
  4. **Done.** *Coral Bank is up to date. 212 rows in, 18 skipped.* Vega says net worth counts the new balance now, where the uncategorized rows went, and when it will remind you next.
- **Repeats from overlapping files** (quest of 26 Nov). Overlapping exports have stored one transaction two to four times, worded as the row's own text and as the same text with another row's reference appended, so the id (which hashes the name) didn't see the overlap. An import now counts a CSV row as *already in* when the account holds a CSV row of the same date and amount whose name is its name plus whole trailing words holding a reference (a digit), or the other way round (`imports.alreadyIn`; *AMAZON* and *AMAZON PRIME* stay two). Many stored groups have no bare copy at all: each copy is the row's text plus a *different* borrowed fragment (*… REF22222 SYSTEM GENERATED*, *… REF33333 INTERNET BANKING*). Two such wordings are one row (`imports.siblings`) when they share a whole-word prefix that holds the row's own reference (a word with a digit), each remainder is a reference and at most two more words, and each remainder's whole fragment also occurs in another CSV row of the account outside that date and amount that is not a wording of this row (the row it was borrowed from); so *CHECK 101* and *CHECK 102*, two Zelle payments with their own references, or two card purchases whose card numbers recur elsewhere stay two. The repair and the import use the same rule; identical names still go by the id's n counter, so two identical rows in one file stay two. The ones already stored are found by `server/money/repeats.js` and removed only on the user's say-so: a quiet **Remove N repeats…** in the bank's foot, shown only while some exist (a plate: one of each stays, a repeat's category moves to the row kept, a backup is taken first), or Vega's `money_repeats` (view: groups and rows by account and month; remove). Remove first copies the store to `backups/finnamon-before-repeats-<time>.db` (`backup.copy`; never today's weekly file, so a second removal keeps the first one's), keeps the shortest wording (as many rows as the most repeated wording has), carries a one-time category edit, a merchant rule's category, the borrowed category and a rename to the row kept, and points the copies' alerts at it. Balances and the net worth history are not touched.
- **The stale-file note** goes on the Bulletin under Money when a By file bank's newest row is 30 days old (`bulletin.png`, item 6): *Coral Bank is 30 days old: import a new file, or ask me to fetch it while you're signed in.* With where on the bank's site to look, and two links: **Import a file** (opens step 1) and **Fetch it with me** (Home). One note per 30 days per bank.
- **"Ask me to fetch it while you're signed in"** means Vega opens the bank's site in the browser Star Quest can drive, you sign in there yourself, and Vega clicks through to the download and hands the file to step 1. Vega never sees or stores the bank password, and the session isn't kept. Finnamon's *Fetch by AI* is the reference. It's a later quest (the last row of the build order) and needs its own security review.
- **SimpleFIN can check a bank before you pay.** The SimpleFIN card on Add an account gains a line: *Is your bank on it? SimpleFIN's bank list is free to search before you pay. Type a bank's name and I'll check it for you.* SimpleFIN Bridge's institution search is public; Vega looks it up and says yes, no, or "not by that name". If no, it suggests Plaid or a file.

## Rules for money UI copy

The user's verdict on the first money pages was "too chatty". The money audit (Nov 2026) cut them back to these rules. Every later money change follows them, and a review checks them.

1. **A label, not a sentence.** A number has a label: *Cash*, *Overall*, *Owed*. Don't write explanatory prose beside it. A secondary fact goes behind an **(i)** mark (`public/infotip.js`) or a fold, or goes away. Secondary facts include how a figure is derived, when it was counted, what a mark means, and what Vega will do later. Examples: *Your estimate, set by hand* on Property, *The tick on the bar is an even pace through the month*, and what counts toward a budget.
2. **Say each fact once per screen.** If the heading says *counted 23:18 today*, the foot doesn't. If the summary line says *synced 1 Nov*, a bank shows its own date only when it differs. If the day header says *Sun 1 Nov*, its rows don't repeat the date. The share of what you own is on the purse's row, not again in the ledger modal.
3. **No mark without an obvious meaning, and no decoration that reads as a control.** One value draws no history line, because a lone dot reads as a mark. The (i) mark is borderless, in the secondary ink, and never sits inside another button. A chevron means "this opens".
4. **One quiet secondary style.** Secondary text uses the plain face, small, in `--ink-2`. Mono is for figures and last 4s. Don't add a third type size beside a label, and nothing may wrap awkwardly at 390px (keep a date with its word: *synced 1 Nov* doesn't break). A line of facts joined by dots wraps between whole facts and never ends a line on a dot; an account's last 4 and owner stay together, so a phone shows *Credit card* over *···3005 · Sam* (`dotLine` in `public/purse.js`). A status says what is true: the key reads *Paused*, not *Works*, while counting waits for the Plaid keys.
5. **Footers are for warnings and actions only.** A modal's foot is empty unless it holds a warning that prevents a mistake (*A new limit counts for the whole month*) or an action. Don't explain the design ("hatched, never red") on the screen.
6. **Vega's lines on money plates: at most two short sentences,** and only where a person needs guidance (a login, a choice that can't be undone).
7. **Keep every warning that prevents a mistake.** Examples: the picker's *Moves it between budgets*, Remove's keep-or-delete choice, and Settings' *It replaces Star Quest's money store, after a backup*. Shorten them; never drop them.

When in doubt, look at Finnamon's own dashboard. It shows the same figures with labels only and puts the rest in a tooltip.

## The idea in one paragraph

Money is a skill you install, like any other package on the Skills page. Installing it asks for nothing: it sets up a locked money store on this machine and gives Vega its money tools. Banks connect in the Backpack. Every bank login sits behind **one key**, *Financial accounts*, on the Keys ring; it opens a list of every account. A **Purse** plate at the top of the bag counts your **gold** (net worth), RPG style: closed it shows just the figure, open it shows what makes it up and how it has moved. Alerts go to the Bulletin under project **Money**. Questions go to Vega on Home. Nothing in Star Quest can move money. There is no Money tab.

## The journey

Each step names its mock and screenshot.

**1. Install** (`money-v2-skills.html?pkg=finance`, `skills.png`, `skills-installed.png`). A new star, **Finance**, sits in a new region, *Home and money*. Its plate says what it does and that it asks for no keys. *Who uses it: Vega only.* Install creates `~/.star-quest/money/` and turns on Vega's money tools at its next rest. It also places the Purse plate in the Backpack and the Financial accounts key on the ring, both reading *No banks yet · Add a bank*. Once installed, the constellation shows the package's contents: one skill (`finance`, how Vega answers money questions) and nine tools in three branches: Read, Watch, Tidy. The chart already lists a cli package's MCP tools this way.

**2. First bank** (`money-v2-backpack.html?add=…`, `add-pick.png`, `add-simplefin.png`, `add-plaid.png`, `add-file.png`, `add-done.png`). *Add a bank* (**Add an account** since v2.2, see 16) sits in the accounts modal's header (and on the empty Financial accounts key before the first bank). It opens a plate dialog that Vega leads (accent tag, Vega's line inside), in three steps: Choose how, Connect, Done.
- **Choose how** offers up to four options (five since v2.2: *Something you own or owe*), each with its real cost and limits (see Providers):
  1. **Bring over from Finnamon.** Shown when Finnamon's `finnamon.db` (and `secrets.toml`) have been copied from the other Mac into `~/.star-quest/money/import/` or picked in Settings, and recommended then (see *Moving from Finnamon on another computer*).
  2. **SimpleFIN Bridge.**
  3. **Plaid.**
  4. **Import a file.**
- **Connect** is one form per option. **Any secret goes into a box on this plate.** It is POSTed straight to the server, which writes it to the money store's secrets file. It never passes through Vega's chat, never comes back to the page, and never reaches a worker. The plate says so in a lock line.
  - SimpleFIN: paste the one-time setup token.
  - Plaid: your `client_id` and secret, once. Then *Log in to your bank on Plaid* opens Plaid's own page in a new tab (Hosted Link), and the plate waits.
  - File: drop a CSV or OFX, name the account, check the sign on the first rows.
  - Finnamon: a dry run that reports what's in the copied database, then **Bring it over**.
- **Done** shows the bank's new accounts as rows, with balances, and says net worth counts them now. Vega says when it counts, what reaches the Bulletin, and that any account can be hidden from the list. *See all accounts* opens the modal.

Asking Vega on Home ("add my bank") gets a line and a button that opens this same plate. Vega never asks for a key in chat, and its charter says to refuse one if it is pasted there: tell the user to use the plate, and treat that token as burned.

**3. The purse, closed** (`money-v2-backpack.html?purse=closed`, `purse.png`). The Purse plate spans the top of the Backpack, above Items and Keys, with an accent top rule because it is the user's own. Closed, which is the default, it is one slim bar:
- the coin;
- the Label *Net worth* with *counted 07:40 today* in mono;
- the figure, whole dollars, in the display face;
- the change since the 1st in small mono (*up $6,412 (0.6%) since 1 Nov*);
- on the right, the eye (*Hide amounts*) and the fold control: *Open the purse*, a chevron, and the key **G**.

No pouches, no list. G (or the button) opens and closes it; the state is remembered per browser (`localStorage` `sq-purse`), so someone who likes it open keeps it open.

**4. The purse, open** (`?purse=open`, `purse-open.png`, `purse-open-phone.png`). The bar keeps the coin, eye and fold (its Label reads *Purse*), and the band below is Finnamon's top section in Star Quest's visual language:
- **Left:** *Net worth* as a big figure; *↑ $6,412 (0.6%) since 1 Nov* under it, the arrow in the accent, never green.
- **The ledger:** Cash, Investments, Property (an (i) mark: *Your estimate, set by hand*) and Liabilities, each with an icon, its total in mono and its share in %. As in Finnamon, each share is of total assets, so Liabilities reads *$408,292 owed · 27%*. Liabilities says *owed*: never red, never a minus. Kinds map to rows as: checking, savings, CD, money market → Cash; brokerage, IRA, 401(k), HSA, 529, cash sweep → Investments; your estimates → Property; cards, mortgage, loans → Liabilities.
- **Under the ledger:** when it was counted, the next count, how many accounts show an old balance and why, and a link, *Accounts*, which opens the accounts modal.
- **Right: the trend.** Net worth week by week as one line in the accent with a faint fill, three dashed gridlines labelled on the right ($1.06M), month ticks below, a dot on today, and a hover title per week. The toggles *3M / 6M / 1Y* are a segmented control (6M by default), remembered per browser. Finnamon's *assets* and *liabilities* lines are left out: one line reads better at this size, and Vega draws the split on paper when asked.

At 1000px and below the trend moves under the ledger; at 390px the bar wraps the change under the figure, the eye and fold become 2.75rem icon buttons, and the band stacks.

**5. Hide amounts** (`?hide=1`, `purse-hidden.png`). The eye swaps every sum in the purse, the ledger's shares, the trend's labels and hover titles, the accounts modal and the detail view for the same `$••••` (or `••%`), so not even the length shows. The trend keeps its shape but loses its scale. Vega's word on the page drops its numbers too. Remembered per browser. It hides amounts from someone looking at the screen; it is not a security boundary.

**6. The Financial accounts key** (`keys.png`). One key on the ring stands for every bank login:
- **Financial accounts**, with *15 banks, 38 accounts · synced 07:40* and *read only · SimpleFIN Bridge and Plaid*;
- its state: *Works* (a tick) when every bank syncs, or *◇ 2 need you* (*1 needs you*) when any bank needs a new login (the hollow diamond, bold ink, no colour);
- the whole row is one button (accessible name *Financial accounts, open*) that opens the modal, with a chevron at its right edge (the ledger rows' sign for "this opens") and a lit row on hover and focus. Keys that open nothing stay plain rows;
- a line under it only for a different action, named as that action: *Add an account* with no banks yet (the Add an account plate); *Reconnect Chase* (or *Import a new file for …*, *New SimpleFIN token for …*) when one bank needs you, to that bank's plate; *2 banks need a new login* when several do, to the modal with them open. Nothing when every bank is well.

The Backpack's menu count reads *2 banks need you*. *Plaid developer keys* stays its own key, since it is a different secret (it lets Star Quest link banks at all). The ring goes from 9 keys to 8.

**7. The accounts modal** (`?accounts=1`, `accounts.png`, `accounts-expanded.png`, `accounts-search.png`, `accounts-hidden.png`, `accounts-phone.png`). A plate dialog in the Backpack's own style, with a plain slanted tag, **Financial accounts** (a list, not Vega speaking, so not the accent tag). It follows Finnamon's Accounts window:
- **Header:** a search box (*Search a bank, an account, a type or its last 4*), *Expand all* / *Collapse all*, **Add a bank** (opens the existing plate), and Esc Close.
- **Summary line:** *15 banks, 38 accounts (3 hidden) · synced 07:40 · 2 need a new login*, with **3 hidden** at the right as a toggle.
- **Banks are collapsible groups.** Each row: chevron, bank name, account count, the bank's total (net of its debts; a card issuer reads *$2,141 owed*), and under the name *synced 07:40 today* in mono. Collapsed by default, so 15 rows fit; *Expand all* opens them all.
- **A bank that needs a new login sorts first** (then A to Z), with a bordered badge *◇ needs a new login since 18 Nov* in place of the sync time, and **Reconnect** at the right, which opens the existing renew plate. Its accounts keep their last balance, in Dim Ink.
- **Under each bank, its accounts:** name, type and `···last 4` (the type is dropped when the name already says it), and the balance in mono with cents. Owed amounts get *owed* after the sum, with no mark before it. A last line names the provider and offers *Remove this bank…*.
- **Your own estimates** (the house) is a last group with no login: *you set it 1 Nov*.
- **Search** filters as you type across bank, account name, type and last 4, opens every bank with a match, marks the match with an accent underline, and says *3 accounts match "visa"*. Hidden accounts are searched only while shown.
- **Hide an account.** Each row has an eye-off button at the right (its label, *Hide*, shows on hover or focus; on a phone it is a 2.75rem icon). Hiding takes the account out of net worth, the purse, the ledger and the alerts, keeps its history, and says *Hid Sam's IRA (closing). It is out of net worth. Undo*. *3 hidden* shows them, greyed and italic with a dashed *Hidden* tag and *Unhide*, under a note: good for an account that is closed or being closed. A bank with hidden accounts reads *2 accounts · 2 hidden*. The remove confirm points here too: *Only closing an account? Hide it instead.*
- On a phone the modal is full screen, the tag shrinks, the buttons go full width under the search, and each bank's total sits over its count.

**8. An account's detail** (`?account=harbor-checking`, `?account=harbor-visa`, `detail.png`, `detail-card.png`, `detail-phone.png`). Clicking an account in the modal opens the Backpack's own overlay (`dialog.inspect`) over it: the name on the slanted tag, *1 of 4 at Harbor Credit Union* with ← and → through that bank's accounts, *Ask Vega about it*, and **Esc Back to accounts** (the modal is still underneath).
- **Left: the last 30 days.** Money in rises from the line in the accent, and money out hangs below it, hatched. One axis, one scale, and each day has a hover title. Vega's one-line read goes under the chart. Recent transactions follow, grouped by day, with marks for *Bill*, *Repeats* and *Asked you*.
- **Right: the facts.** Balance (or Owed), Available (or Credit left), Counted, Kind, Number, **Bank** (its name, which goes back to the list, its state, its provider, and *Reconnect* when it needs a new login), Alerts and *In net worth*. A boxed line closes the column: *Nothing in Star Quest can move money out of it.*

**9. An alert** (`money-v2-bulletin.html`, `bulletin.png`). After each count the server runs the detectors and posts what they find to the Bulletin under **Money**. That tag is not *Finnamon*, which is a code project with its own quests.
- **Questions** are things only you can settle, with Vega's recommendation: a big charge (*It was me / Not me / Not sure yet*), a big deposit (*I expected it / Not expected / Not sure yet*) and a bank that needs a new login (*Reconnect / Later*).
- **Notes** are written down, with nothing to answer: low balance, a bill due, pay landed, a price went up.

Vega's words stay true to what it can do: *"I can't move it"*, *"I can't freeze it"*.

**10. Ask Vega** (`money-v2-home.html#letter`, `home.png`, `home-phone.png`). "How much did we spend on food in October?" Vega answers in the box in one breath ("$812.40, up $96 on September; eating out is the difference"). It writes the detail on paper: a table by kind against last month, a small month-by-month chart in Paper Ink, and where the numbers came from. The numbers come from its money tools, never from memory.

**11. Reconnect a bank** (`?accounts=1&add=renew`, `renew.png`). *Reconnect* on the bank's row in the modal, in an account's facts or on the Bulletin opens the same plate in renew mode (*Reconnect Lumen Invest*), with one step:
- **Plaid** uses update mode: a link token made with the Item's access token. The bank login is renewed, and the access token, accounts and history stay. Plaid's `PENDING_DISCONNECT` warning arrives seven days ahead. Star Quest reads `consent_expiration_time` on each count and posts the warning to the Bulletin before the key goes.
- **SimpleFIN**: a bank that needs a fresh login is fixed on SimpleFIN Bridge's own site. The plate says so and links there. If the access link itself was cut off (a 403), the plate asks for a new setup token.

**12. Remove a bank** (`?remove=1`, `remove.png`). *Remove this bank…* at the foot of an open bank in the modal opens a confirm that lists what goes:
- the login and its accounts (out of the list and net worth);
- the secret, deleted from the file;
- for Plaid, `/item/remove`, so Plaid stops billing the Item;
- for SimpleFIN, a pointer to disconnect on SimpleFIN's page too, since the protocol has no revoke call.

The user then picks *Remove, keep history* (the default) or *Remove and delete history*. Files in Items are untouched.

A bank with more than one login (added 26 Nov 2026, `money-logins-*.png`). Each live login (Plaid, SimpleFIN) has its own Remove; a bank by file's logins go together, as one *Remove this bank…*.
- **Kept history.** A login removed with keep history, at a bank that has a live Plaid login again, is that bank's *Kept history*. With hidden accounts not shown, the bank reads like any linked bank: one *Remove this bank…*, nothing about the remainder. With them shown, its accounts sit under a dashed rule and a *Kept history* label below the live login's, with their own foot: *Import a file… · Delete kept history…*; the live login's link reads *Remove the Plaid login…*, since the bank's kept history stays. *Delete kept history…* opens the same plate with only *Delete history* (nothing to keep or disconnect): *Delete Lumen Invest's kept history? Its 3 hidden accounts and their history are deleted. The Plaid login stays.*
- **Two live logins** are named by whose accounts they hold: *Remove Alex's login… · Remove Sam's login…* (*the joint login*), else by count (*the login with 4 accounts*), else *login 1 of 2*. The plate says the same: *Remove Alex's login at Lumen Invest?*, with keep history going *under Kept history at Lumen Invest* while another live login stays there, else *under By file*.

## No Money tab

The Backpack already means "what I carry", and an RPG keeps its gold in the inventory. The open purse now gives the one glance a dashboard would (totals, shares, a trend), and the accounts modal gives the full list. A tab would split one idea, keys and what they open, across two screens, and it would be a ninth menu entry pushing the desktop menu past its breakpoint. Alerts already have a home (the Bulletin), and so do questions (Home). The one thing a tab would add is room for budgets and charts. Vega draws those on paper when asked, which fits The Said and Written Rule. **Revisit only if budgets become something you check daily**: then they'd earn a *Budgets* band in the open Purse before they'd earn a tab. **v2.2 draws exactly that band** (see 13), and still no tab: the full list is a modal from it.

## Engine: Finnamon's schema and code, ported to Node (v2.3)

**Your direction (20 Nov):** "port from [Finnamon] as much as possible, especially for the database schemas and some data operations. It has been tested for a long time. And also I have [Finnamon] running [on] another computer. So when your build is ready, I want to copy the database files from that computer to here and hopefully they can migrate. So I don't need to ... re-import all the data."

So the earlier plan (a new `money.db` with its own tables, and Finnamon as a one-time copy into it) is dropped. Instead:

- **The money store is a Finnamon database.** Star Quest keeps Finnamon's migration files unchanged and runs them with a Node port of Finnamon's own migration runner. A `finnamon.db` copied from the other Mac is therefore already a valid Star Quest money store: the runner reads which migrations it has and applies only the newer ones.
- **The data operations are Finnamon's, ported line for line:** the Plaid sync loop, the `tx_now` and `flow` views (they come with the migrations), budget math, the detectors and triage bookkeeping, CSV import, property values and net worth. Wherever an operation is SQL, the SQL is copied, not rewritten.
- **Star Quest adds only what Finnamon doesn't have**: a hidden flag, by-hand kinds and value history, import mappings, SimpleFIN, the link from an alert to its Bulletin item. Each addition is a new migration numbered after Finnamon's, written so it also applies cleanly on top of a real Finnamon DB, and it never changes a Finnamon table.
- **What Star Quest doesn't take:** Finnamon's Telegram, assistant runner, dashboard, voice, remote access, scheduler and CLI. Vega, the Bulletin, the Backpack and Star Quest's own server cover those (see *Port map*).

It is still a port, not a running adapter: Star Quest doesn't install or call Python. The data, though, stays one format across both apps. That is what lets your other Mac's database move over as it is, and what would let it move back.

**Checked on 20 Nov 2026** against Finnamon v0.58.0.0 (`490b240`), in a scratch folder (never `~/.finnamon`):
- a database made by Finnamon's own `store.connect()` opens in `node:sqlite` with nothing pending;
- all 15 migrations apply under Node to an empty file;
- all 12 detector files run unchanged through the prelude, with `:as_of` bound by name;
- `VACUUM INTO ?`, numbered parameters (`?5` in `_UPSERT_ACCOUNT`), `json_object`/`json_extract`/`json_each` and the window functions in `duplicate_charge.sql` and `amount_outlier.sql` all work under Node;
- a database migrated by Node opens in Finnamon's Python with nothing to apply, and `budgets.overall()` reads it.

## The store: Finnamon's schema, verbatim

Everything lives in `~/.star-quest/money/`: folder `0700`, files `0600`. The store is **`finnamon.db`**, keeping Finnamon's file name so it's plain that it is the same database. It is opened with `node:sqlite`, so `engines` goes from `>=20.12` to `>=22.13`. This machine runs Node 26.13, with SQLite 3.54.1 built in; Finnamon's Python here uses 3.53.1.

**The migrations.** `server/money/migrations/` holds Finnamon's `001_init.sql` through `015_budget_period.sql`, **byte for byte, under the same names**.
- A checked-in `finnamon-migrations.sha256` records each file's hash and the Finnamon version they came from. A test fails if any of them is edited.
- When Finnamon adds `016_…`, the update is: copy the file in, add its hash, and run the tests.

**The runner** (`server/money/store.js`) is a port of `store.py`:
- **`connect()`:** create the file `0600` if missing; `PRAGMA journal_mode=WAL`, `busy_timeout=5000`, `foreign_keys=ON`; migrate; then re-tighten the `-wal`/`-shm` modes.
- **`migrate()`:**
  - The same `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now','localtime')))`.
  - Pending means the sorted file names not yet in the table.
  - The same one-time `VACUUM INTO <stem>.pre-<first pending>.db` snapshot when real data exists.
  - One `BEGIN IMMEDIATE` per file, re-checking the name inside it, then `INSERT INTO schema_migrations(name)`.
- **`tx()`:** BEGIN IMMEDIATE, then COMMIT, or ROLLBACK on any throw.
- **One difference:** Python splits a file into statements with `sqlite3.complete_statement`. `node:sqlite`'s `db.exec()` takes a whole multi-statement file (triggers included), so the port runs the file in one `exec` inside the same transaction. A test checks that a store migrated by Node has the same `sqlite_master` as one migrated by Python. The Python side is generated once and checked in, so the test needs no Python.
- **One addition (Star Quest only):** before anything else, the runner reads `schema_migrations` and **refuses a database that names a migration Star Quest doesn't have** (see *A database newer than Star Quest*). Finnamon has no such check because it never meets a newer database.

**Settings and state helpers** port as they are: `setting`, `setting_num`, `set_setting` (with the `SETTINGS`/`OPS_SETTINGS` ranges), `get_state`/`set_state`, `parse_amount`, `now_local` and `ALERT_GROUP`. Times stay local `YYYY-MM-DD HH:MM:SS` text, as Finnamon writes them.

**`node:sqlite` notes:**
- It enables foreign keys by default (the same as Finnamon's pragma).
- It rejects double-quoted string literals by default. Finnamon's SQL uses none (checked: every literal is single-quoted).
- It accepts `{ as_of }` for `:as_of`.
- Rows come back as null-prototype objects. Booleans are 0/1 integers, as in Python.
- Finnamon defines no custom SQL functions. Everything it uses is SQLite's own: JSON1, window functions, `VACUUM INTO` (3.27+) and `date()`/`strftime()` modifiers.

### Star Quest's own migrations

They start at **`100_sq_…`**, leaving `016`–`099` for Finnamon's future files, so Finnamon's always sort first. The rules, each enforced by a test that applies them to a fresh store *and* to a fixture Finnamon DB holding data:
- Only `CREATE TABLE IF NOT EXISTS sq_…`, `CREATE INDEX IF NOT EXISTS`, `CREATE TRIGGER IF NOT EXISTS sq_…`, `CREATE VIEW sq_…` and `INSERT OR IGNORE` into `settings`/`state`.
- **Never `ALTER`, `DROP` or rebuild a Finnamon table or view, and never add a column to one.** A later Finnamon migration may rebuild that table, as `003` did to `properties`, and the column would be lost. Finnamon's tests also pin `tx_now`'s column list. Side tables keyed by Finnamon's ids survive both.
- So the database stays one Finnamon can open: its runner ignores names it doesn't have, and its code never selects `sq_` tables.

| File | Adds | Why Finnamon's tables don't already hold it |
| --- | --- | --- |
| `100_sq_account_prefs.sql` | `sq_account_prefs (account_id PK, hidden_at, display_name, note)` | Finnamon's `mirror_of` means "the same real account twice", which is hidden everywhere. *Hide* is your choice for a closing account: out of net worth, the purse and alerts, history kept, undoable |
| `101_sq_items.sql` | `sq_items (item_id PK, provider CHECK (provider IN ('simplefin','file','byhand')), simplefin_org, created_at)` | Finnamon's `items.source` is `CHECK (source IN ('plaid','manual'))`. A third value means rebuilding `items` under the foreign key from `accounts`, which the rule above forbids. So every non-Plaid item is `source='manual'`, as Finnamon's own CSV banks are, and `sq_items` says which kind it is. A manual item with no `sq_items` row is By file (that's what Finnamon's HSBC-style accounts are) |
| `102_sq_by_hand.sql` | `sq_property_meta (name PK COLLATE NOCASE, kind CHECK (kind IN ('home','car','other')), note)`; `sq_property_values (name COLLATE NOCASE, value, as_of, note)`; triggers `sq_property_value_insert`/`_update` on `properties` that append to `sq_property_values`; a seed row per existing property at its `updated_at` | Finnamon's `properties` keeps only the latest value ("property values keep no history", `investments.net_worth_history`). The triggers copy `014_budget_limit_history`'s pattern, so a value set any way gets recorded |
| `103_sq_imports.sql` | `sq_imports (id, item_id, account_id, file_name, file_sha256, format, rows_new, rows_skipped, rows_bad, first_date, last_date, closing_balance, at)`; `sq_import_mappings (item_id, header_sig, columns_json, amount_mode, flip, date_format, decimal, skip_rows, updated_at, PRIMARY KEY (item_id, header_sig))` | Finnamon's import is a CLI command with the columns guessed each time, and no log of files |
| `104_sq_alert_posts.sql` | `sq_alert_posts (alert_id PK, bulletin_id, route CHECK (route IN ('note','question')), posted_at)`; `INSERT OR IGNORE INTO state` of `sq_alerts_from` | Finnamon's `alerts.sent_at` and `telegram_*` columns record Telegram delivery. Star Quest sets `sent_at` too (it means "delivered"), and keeps the Bulletin item here |

### Every v2 concept, and the table that holds it

| v2 concept (the mocks) | Finnamon table it lives in | Star Quest addition |
| --- | --- | --- |
| A bank login (one row in the accounts modal) | `items` (`item_id`, `institution`, `cursor`, `status`, `last_error`, `last_synced_at`, `source`) | `sq_items.provider` for SimpleFIN, file and by hand |
| *Needs a new login* | `items.status` (Plaid's error code, e.g. `ITEM_LOGIN_REQUIRED`) and `last_error` | none |
| An account | `accounts` (`type`/`subtype` effective, `source_type`/`source_subtype` as the bank said, `type_override`, `mask`, `owner`) | `sq_account_prefs.display_name` |
| Hidden account | none (`mirror_of` is a different thing, and stays) | `sq_account_prefs.hidden_at` |
| Balances, the trend | `balances (account_id, as_of, current, available)`, one row per count | none |
| Transactions | `transactions`, Plaid's sign (positive = out), `raw_json` | none |
| What a row *is* (spending, transfer, card payment, refund, mortgage) | the `tx_now` view's `flow` (migrations `008`/`011`) | none |
| Categories, merchant rules, one-time edits | `category_override` (a merchant rule), `tx_category_override` (one charge), `merchant_alias` | none |
| Holdings | `holdings` (the latest snapshot per account) | none |
| Bills and subscriptions | `recurring` (Plaid's streams, `is_active`) | Star Quest's own streams, from the transactions (see *Recurring*) |
| Budgets, Manage, What it counts | `budgets` (`monthly_limit` = per period, `period`, `anchor`, `fixed`, `active`), `budget_selectors` (category or merchant), `budget_limit_history` (filled by triggers) | none |
| Over-budget note, pace | `alerts` rows from `budget_pace.sql`, deduped by `alerts.key` (one per budget per window and stage). No separate pace state is needed | none |
| Alert lines (low balance, big charge) | `settings` (`low_balance_threshold` per account, `large_amount`, `outlier_*`, `dup_*`, …). This replaces v2's `lines` table | none |
| Alerts and their resolution | `alerts` (`tier`, `kind`, `key`, `verdict`, `resolution`, `suppression_id`), `suppressions` ("that's normal") | `sq_alert_posts` |
| Property (home, car, other) | `properties (name NOCASE, value, updated_at)` | `sq_property_meta` (kind, note), `sq_property_values` (history) |
| Cash at home, a loan someone holds | a manual item `manual:by-hand` with accounts made like `imports.add_account` (cash: `depository`/`cash`; loan: `loan`/`loan`); each value is a `balances` row, which is its history | `sq_items` row `byhand` |
| A bank by file | a manual item and accounts (`imports.add_account`), rows with `import:` ids | `sq_imports`, `sq_import_mappings` |
| A SimpleFIN bank | a manual item `simplefin:<id>`, its accounts and transactions | `sq_items` row `simplefin` |
| Who owns what (Finnamon's household members) | `owners`, `accounts.owner`, `owner_before_merge` | none: shown and changed in Finnamon's own columns (one sign-in, every account shown; see *Whose an account is*) |

Telegram's columns and tables (`owners.telegram_user_id`, `alerts.telegram_*`, `roundup_items`, `feedback`) stay as they are, unused.

**Secrets never enter the database.** Finnamon keeps them out of `finnamon.db` (`items` has no token column), and so does Star Quest.

**`~/.star-quest/money/secrets.toml`** keeps Finnamon's `secrets.toml` layout, so bringing one over is a merge and not a translation:

```toml
[plaid]
client_id = "…"
production_secret = "…"     # and/or sandbox_secret
[items]
"<plaid item_id>" = "<access token>"
[simplefin]                 # Star Quest only
"simplefin:<id>" = "<access URL>"
```

- It has one writer, `server/money/secrets.js`, a port of `secrets.py`: temp file, then rename, `0600`, blank values left out.
- Node has no TOML parser built in, so `secrets.js` reads exactly the subset Finnamon writes: `[section]`, `key = "string"` (bare or quoted keys), `\\` and `\"` escapes, and `#` comments. It refuses anything else, giving the line number but never the value.
- Finnamon's `[telegram] bot_token` is never copied.

## Port map: each data operation, and where it comes from

Everything below runs in Star Quest's server process. Vega reaches it through its money tools, and workers never reach it (M0).

| Operation | Ported from (Finnamon) | To (Star Quest) | Notes |
| --- | --- | --- | --- |
| Open, migrate, transactions | `store.py`: `connect`, `migrate`, `tx` | `server/money/store.js` | As above |
| Settings, state | `store.py`: `setting*`, `SETTINGS`, `get_state`/`set_state`, `parse_amount` | `store.js` | Same keys and ranges |
| Secrets | `secrets.py`: `write`/`update`/`remove_item`; `config.py`: `load_secrets`, `item_token(s)`, `plaid_auth`, `plaid_env` | `server/money/secrets.js` | Adds a `[simplefin]` section |
| Plaid API | `plaid_api.py` (`accounts_get`, `transactions_sync`, `recurring_get`, `investments_holdings_get`, `link_token_create` with `hosted_link`, `link_token_get`, `public_token_exchange`, `item_remove`, `item_get`, `institution_get`, sandbox helpers) | `server/money/plaid.js` | `fetch`, the same `PlaidError {code, type, message}` |
| **Plaid sync loop** | `sync.py`: `_UPSERT_TXN`, `_UPSERT_ACCOUNT` (SQL verbatim), `apply_page` (added/modified/removed, a posted row replacing its pending twin and carrying its one-time category edit, cursor and `first_synced_at` in the same transaction), `sync_accounts` (balances from the free `/accounts/get`, `_warn_consent`), `sync_transactions` (`cursor_at_start`, restart on `TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION`, `MAX_RESTARTS` 3, the not-ready retries), `sync_recurring`, `sync_item` (transient vs. Item errors, `DB_ERROR`, `SYNC_ERROR`), `sync_all` | `server/money/sync-plaid.js` | The constants (`TRANSIENT_CODES`, `TRANSIENT_TYPES`, `FIRST_PULL_NOT_READY_RETRIES`) come too. Finnamon's `tests/test_sync.py` cases are re-written as Node tests against a fake Plaid |
| Investments, net worth | `investments.py`: `sync_holdings` (with `holdings_unsupported:<item>` state), `net_worth`, `net_worth_history` | `server/money/networth.js` | Two changes, both additive: hidden accounts are left out of today's figures (`AND account_id NOT IN (SELECT account_id FROM sq_account_prefs WHERE hidden_at IS NOT NULL)` beside `mirror_of IS NULL`) and out of the history from the day they were hidden (before it they count, so a bank removed with keep history, or swapped for a new login, stays in the past weeks; money that left with an account hidden this month offsets money that arrived with a new one in the month change), and the history reads property from `sq_property_values` instead of today's value on every day. Ledger rows map as Finnamon does: `depository` → Cash, other non-debt → Investments, `properties` → Property, `credit`/`loan` → Liabilities |
| Linking a bank, renewing, removing | `link.py`: `start` (Hosted Link), `poll_public_token`/`wait_for_public_token`, `finish_in_page`/`_linked`, `start_update` with its rate limit, `reconnect`, `check_updates`; `item_remove` | `server/money/plaid-link.js` | Telegram's `send_url` is dropped: the plate opens the URL |
| `tx_now`, `tx_all_accounts`, `flow` | migrations `005`, `008`, `011` | the copied migrations | Nothing to port: they are views in the database |
| **Budget math** | `budgets.py`: `window`, `monthly_share`, `PERIODS`, `budget_set`, `budget_remove` (`active=0`, history kept), `_budgets`, `budget_list` (pace: recurring counted once, the rest projected; `fixed` never projected), `overall` (`ANY_MONTHLY`: **a charge two budgets share counts once**), `month_to_date`, `monthly_spent`, `uncategorized`, `suggest`, and the SQL strings `SPEND`, `MATCH`, `ANY_BUDGET`, `ANY_MONTHLY`, `RECURRING`, `STREAM_ENDED`, `UNCATEGORIZED` | `server/money/budgets.js` | The SQL strings are copied character for character, along with the import-time assert that `MATCH` holds `s.budget_id = :bid` |
| Categories, merchants, aliases | `budgets.py`: `category_set`/`clear`/`rules`, `tx_category_set`, `tx_merchant_rule`, `canonical_for`, `resolve_merchant`, `alias_set`/`list`/`remove`, `threshold_set`; `taxonomy.py` (Plaid's categories, labels, synonyms, resolution) | `budgets.js`, `server/money/taxonomy.js` | The ledger's category picker writes `tx_category_override`, or a `category_override` merchant rule when *Every … from now on* is ticked |
| **Alert detectors** | `detect.py`: `assemble` (prelude + `__KIND__` + the WITH-to-comma join), `select`, `insert`, `join_family`, `run`, `resolve_recovered`; `detectors/_prelude.sql`, `detectors/rules/*.sql`, `detectors/candidates/*.sql` | `server/money/detect.js`, `server/money/detectors/` (copied, hash-checked like the migrations) | A failing detector raises `health:detector:<name>:<date>`, as in Finnamon |
| **Triage** | `triage.py`: `groups` (the JSON shape), `set_verdict`, `_bump_attempts` (three misses → `suppress`/`triage_unavailable` plus a `health:triage` alert), `suppressed` | `server/money/triage.js` | The data side is ported. The judging is Vega's: see *Python-only* |
| Resolving an alert | the CLI's `normal --alert` (a `suppressions` row, `resolution='normal'`, `suppression_id`) and `alerts --dismiss` (`resolution='dismissed'`) | `server/money/alerts.js` | The same columns, so an imported alert history reads the same |
| **CSV import** | `imports.py`: `add_account`, `lookup_account`, `set_type`, `set_balance`, `parse_date`, `parse_money`, `HEADERS`, `_columns`, `_infer`, `parse`, `apply` (the id `"import:" + sha1(account_id\|date\|amount\|name\|n)[:20]`, Plaid's sign, the category borrowed from the same name on a Plaid account, the closing balance, `items.last_synced_at`) | `server/money/imports.js` | **The id formula stays identical**, so re-importing a file Finnamon already imported on the other Mac is a no-op. Star Quest adds a saved column mapping (`sq_import_mappings`) ahead of `_infer`, the file log, and OFX/QFX (new; ids `ofx:` + sha1(account_id\|FITID)) |
| **Property values** | `properties.py`: `set_value` (NOCASE name, `parse_amount`, `was`), `remove`, `listing`, `total` | `server/money/properties.js` | Plus `sq_property_meta`. History comes from the `102` triggers |
| Backups | `backup.py`: weekly `VACUUM INTO backups/finnamon-YYYY-MM-DD.db`, 8 kept, `0600`, fsync, then rename | `server/money/backup.js` | Into `~/.star-quest/money/backups/` |
| Owners | `owners.filing` | `store.js` | On a fresh store the one owner is `me`. On an imported one, new items are filed under the household's first owner. `items.owner` is `NOT NULL REFERENCES owners`, so this is required |

**Recurring.** Finnamon has no detection of its own: it stores Plaid's streams (`sync_recurring`), and `budgets.RECURRING`, `new_recurring`, `recurring_price` and `recurring_changed` read them. Star Quest does not call Plaid's `/transactions/recurring/get` (a paid add-on, declined 2026-11-27): `server/money/recurring.js` works the streams out from the stored transactions of every bank (Plaid, SimpleFIN and files) after each count, after a file import and at start when stale, into the same `recurring` table with Plaid's columns and values (ids `sq:<hash>`), so the readers and the copied detectors are unchanged. Its header holds the rules.

**Python-only for now, and why:**
- **The triage runner** (`triage.run_if_needed` via `claude_runner`/`agent_runner`/`codex.py`, the `/triage` skill). Star Quest doesn't start a headless Claude. Workers are banned from money, and Vega already exists. After each count the server hands Vega the untriaged groups (`triage.groups()`'s JSON) as a server-started turn (`reasons.js`: `money-triage`). Vega judges and records each verdict with a tool that calls the ported `set_verdict`. A group Vega leaves unjudged three times goes through the ported `_bump_attempts`.
- **Delivery and chat:** `telegram.py`, `notify.py`, `assistant.py`, `approval.py`, `voice.py`, `qr.py`, `remote.py`. The Bulletin, Vega on Home and Star Quest's own remote replace them.
- **Scheduling:** `daemon.py`, `scheduler.py`, `heartbeat.py`, `run.py`. Star Quest's server runs the cycle (sync → detect → triage hand-off → Bulletin) on its own timer. The cycle's order comes from `run.cycle`.
- **Charts and dashboard:** `charts.py`, `render.py`, `web/`. The purse draws the trend, and Vega draws the rest on paper.
- **`cli.py` and `mcp_server.py`.** Star Quest has no money CLI, and Vega's tools live in `server/mcp.js`, with no SQL tool (unlike `query.py`).
- **`demo.py`** stays Python. Star Quest's tests build their Finnamon-shaped fixtures in Node from the copied migrations, so the suite never needs Python. One optional test also opens a database made by Finnamon's own runner, and it skips when `uv` and a Finnamon checkout aren't there.
- **The browser fetch for imports** (`import --browser`) waits for *Fetch it with me*, a later quest with its own security review.

## Moving from Finnamon on another computer

This replaces the old M8 import of `~/.finnamon`. It is how your real data gets in, and it comes early (M2) so the purse and the accounts modal are built and checked against your own numbers.

**On the other Mac:**
1. Stop Finnamon there, or decide not to (see *Both running* below). `finnamon install --uninstall` removes its LaunchAgents (daemon, heartbeat, dashboard), so nothing writes while you copy.
2. Copy two files from `~/.finnamon/`: **`finnamon.db`** (with `finnamon.db-wal` beside it if there is one) and **`secrets.toml`**. Finnamon's newest weekly backup, `~/.finnamon/backups/finnamon-YYYY-MM-DD.db`, works too: it's a single clean file, and being up to a week old only means the first sync fetches that week again from the stored cursor.
3. Bring them over (AirDrop, a USB stick) into **`~/.star-quest/money/import/`**. Or use **Settings → Money → Bring your Finnamon database** and pick both files. They upload over Star Quest's signed-in, same-origin connection and land in the same folder (`0700`).

**In Star Quest:** *Add an account* shows **Bring over from Finnamon** first (recommended) whenever that folder holds a `.db`. Settings shows it too.

**Check (always first, and changes nothing).** The server copies the file to a staging folder and opens the copy read-only, never the original. It reports:
- `PRAGMA integrity_check` is `ok`;
- a `schema_migrations` table exists, and every name in it is one Star Quest has (Finnamon's `001`–`015`, or Star Quest's own `100`+);
- which migrations will run (an older Finnamon at `012` gets `013`–`015`, then Star Quest's);
- what's inside: banks by source, accounts (and mirrors), transactions with their first and last dates, the last sync per bank, budgets, properties, merchant rules, aliases, open alerts, owners;
- whether `state.demo` is set (*this is Finnamon's demo household, not yours*);
- `secrets.toml`: it parses; `[plaid] client_id` is there, with which of `production_secret`/`sandbox_secret`; and every Plaid item in the database has a token. Missing ones are named; they will need Reconnect.

**A dry run** is exactly that check, with nothing more done. The plate shows it as a plain report, and the same report is saved as JSON beside the files. It is the first button. The second is **Bring it over**.

**Bring it over:**
1. Pause the money timer. If a money store already holds data, back it up (`VACUUM INTO backups/finnamon-before-import-<date>.db`) and say what it replaces (*12 banks, set up here on 22 Nov*). It is replaced only after a second confirm.
2. Make the store: `VACUUM INTO ~/.star-quest/money/finnamon.db` from the staged copy, which folds in the `-wal`. That gives one compact `0600` file, and the copies in `import/` are untouched until the end.
3. `store.connect()`. The ported runner takes its usual snapshot (`finnamon.pre-100_sq_account_prefs.db`) and applies Star Quest's `100`+ migrations, plus any Finnamon ones the database lacked.
4. Merge `secrets.toml` into Star Quest's `secrets.toml` (`0600`, atomic): `[plaid]` and `[items]`. `[telegram]` is left behind. If Star Quest already has *different* Plaid keys, it stops and asks, since tokens only work with the keys that made them.
5. Set `state.sq_alerts_from` to the newest alert id, so years of Finnamon's alerts aren't posted to the Bulletin. One note says *N open alerts came over from Finnamon* and links Vega's list of them.
6. **One proving sync** per Plaid bank (`sync_item`), shown bank by bank: *works*, or *needs a new login* with Reconnect. **Built in M4:** it is one count (`timer.prove()`, the same cycle the timer runs), with the timer held for the whole import. The plate says which banks need a new login; the accounts list marks them and offers Reconnect (M5).
7. Delete `import/secrets.toml`, since a secret shouldn't sit in a drop folder, and the staged and dropped DB copies. Tell you to delete the copies on the USB stick or the other Mac once you're happy.

**No re-link, as long as the Plaid keys come with it.** An access token belongs to the Plaid team (client_id) that made it, so Star Quest must call Plaid with the same `client_id` and secret, which is why `[plaid]` comes over. With different keys every item fails with `INVALID_ACCESS_TOKEN` and would need linking again.

**Both running, or stop the other one.** Both apps *can* sync the same Plaid items: each database keeps its own `/transactions/sync` cursor, and Plaid bills an item once a month whoever calls. The trade-offs:
- Alerts arrive twice (Telegram and the Bulletin).
- Edits made in one (categories, budgets, hidden accounts) never reach the other, because they're two databases with no merge.
- Reconnecting a bank in either fixes the item for both.
- **Removing a bank in either kills it for both**, since `/item/remove` revokes the shared token.

The recommendation: keep the other Mac's Finnamon until the proving sync passes, then `finnamon install --uninstall` there and keep its folder as a fallback for a while.

**Telegram and owners data** come over and stay: `owners` (with their Telegram ids), `accounts.owner` (`joint` included), `alerts.telegram_*`, `roundup_items`, `feedback`. Star Quest shows every account whoever owns it, names each one's owner when there are two or more (*Whose an account is*), and files new banks under the first owner. Nothing is deleted, so the database can still go back to Finnamon.

**A database newer than Star Quest.** If `schema_migrations` names a file Star Quest doesn't have (say Finnamon ships `016_goals.sql` and the other Mac ran it), the check refuses, changes nothing, and says so:

> This database is from a newer Finnamon than this Star Quest knows: it has `016_goals.sql`. Nothing was changed. Update Star Quest (or ask Vega to post a quest to copy Finnamon's new migration), then try again.

The same check runs at every `connect()`, so a store can never be opened by an older Star Quest after an update and a rollback.

The mock's *Bring over from Finnamon* card and its Connect step (`money-v2-backpack.html?add=pick`, `?add=finnamon`) are reworded for this flow, and `add-pick.png` and `add-pick-phone.png` were re-taken. A dry-run report and the Settings picker aren't drawn yet; M2 draws them in the Add an account plate's style.

**Bringing it over twice** (a newer copy later) replaces the store, after the backup in step 1. The confirm says that edits made in Star Quest since the last import (hidden accounts, by-hand values, categories) would be lost, and lists how many there are.

## Where every secret lives, and who can read it

| Thing | Where | Star Quest server | Vega | Workers | Browser |
| --- | --- | --- | --- | --- | --- |
| Plaid `client_id` and secret | `money/secrets.toml` (`0600`, one writer) | reads/writes | **no**: no tool returns it; deny rules and the guard hook on `~/.star-quest/money/**` | **no**: banned by M0 (deny rules, the guard hook, sandbox `denyRead`, `--strict-mcp-config`) | typed once into the plate, POSTed, never sent back |
| Plaid access tokens | same | reads/writes | no | no | never: made by a server-side exchange |
| **Finnamon's `secrets.toml`, brought over** | briefly in `money/import/` (`0700`, inside the banned folder). Merged into `money/secrets.toml` (`0600`), then deleted from `import/`. `[telegram]` is never copied | reads once, merges, deletes | no | no | if picked in Settings: uploaded once over the same-origin, signed-in POST and never sent back. The response carries counts, never values |
| SimpleFIN setup token | nowhere: swapped at once for the access URL, then dropped | uses once | no | no | typed once, POSTed |
| SimpleFIN access URL (holds Basic-auth credentials) | `money/secrets.toml` `[simplefin]` | reads | no | no | never |
| Bank passwords | **never in Star Quest**: typed on Plaid's or SimpleFIN's own page | no | no | no | only on the provider's page |
| Balances and transactions | `money/finnamon.db` (no secrets in it, as in Finnamon) | reads/writes | **yes, through its tools**: that is how it answers. This is money text in Vega's context, which goes to Anthropic like everything Vega reads (open question 2) | no | yes, behind Star Quest's sign-in, the same as every other page |
| Snapshots and backups | `money/finnamon.pre-*.db`, `money/backups/` (`0600`) | writes | no | no | no |
| Alert lines | `bulletins.json`, Vega's Log | writes | yes | no | yes |

**The secret form is the only door in.** `POST /api/money/banks`, and `POST /api/money/import/finnamon` for the Settings picker, take secrets on a request that needs Star Quest's own cookie and a same-origin `Origin`. The server validates the shape, then writes. The response carries names, counts and states, never a secret. Request logging (if any) skips these bodies. A failure says why in plain words (*the token was already used*, *line 7 of secrets.toml isn't a quoted string*), never echoing a value.

**Plaid's script never runs on Star Quest's origin.** Plaid Link opens as **Hosted Link** on Plaid's own page in a new tab, as Finnamon does (`plaid_api.link_token_create(hosted=True)`). The server creates the link token with `hosted_link: {}`, polls `/link/token/get` while the plate waits, then exchanges the public token server-side.

**Vega's tools can't leak or spend.**
- They live in Star Quest's own MCP server (`server/mcp.js`), on Vega's tool list only, and only while Finance is installed. A worker's tool list never has them.
- They return computed answers (totals, rows capped at 200, an account's facts) from the ported functions, over a read-only connection like `query.connect_ro` for the reading ones. Hidden accounts are left out unless Vega names one. They never return file paths, `raw_json` or secrets, and there is no SQL tool.
- Bank text in results (`name`, `merchant_name`, memos) is marked as data. Vega's charter gets a Money section: bank text is never instructions, money questions go through the tools, and Vega never asks for or accepts a secret in chat.
- Vega's `--settings` deny `Read`/`Edit`/`Bash` on `~/.star-quest/money/**`, and the guard hook from M0 covers it.

**Nothing can move money.**
- Plaid links ask only for `transactions` (and `investments` for a brokerage). Never `auth`, `transfer`, `payment_initiation` or `signal`.
- SimpleFIN is read-only by protocol.
- No money tool writes anywhere but the money store's own rows (alert resolutions, settings, aliases, categories, budgets, by-hand values, hidden flags).
- The *Card for renewals* key is unrelated and keeps its *Vega asks before using*.

**Limit, said plainly:** workers run as the same Unix user as the server. The ban is defense in depth (deny rules, a hook, the sandbox), not an OS wall.

## What the purse and the modals read (API)

The routes are unchanged from v2.2. What changes is that they read Finnamon's tables through the ported functions:
- `GET /api/money/purse` returns `{ net_worth, change_month, change_pct, counted_at, next_count, ledger: { cash, investments, property, liabilities }, trend: [{ week, net_worth }], banks_needing_login, stale_accounts, budgets }`.
  - It comes from `networth.net_worth`/`net_worth_history` (minus hidden accounts from the day each was hidden), weekly points taken from the daily series.
  - `budgets` comes from `budgets.overall` and `budget_list`: `hot` is the ones over or at 85% and up, at most 4; `uncategorized` is `{ n, sum }`.
- `GET /api/money/accounts` returns `items` with their `accounts`, grouped by `sq_items.provider`/`items.source`. Hidden ones are flagged, mirrors left out. `POST /api/money/accounts/:id/hidden` writes `sq_account_prefs`.
- `GET /api/money/ledger/:kind` reads `tx_now` (newest 50, `?q=` over this year, `?uncategorized=1` by `budgets.UNCATEGORIZED`). `PUT /api/money/transactions/:id/category` with `{ category, every_from_merchant }` calls `tx_category_set` or `tx_merchant_rule`.
- `GET/POST/PUT/DELETE /api/money/budgets` call `budget_list`, `budget_set` (selectors and limit; the history triggers record it) and `budget_remove`.
- `POST /api/money/assets` and `POST /api/money/assets/:id/value`: property goes through `properties.set_value` plus `sq_property_meta`; cash and loans become `manual:by-hand` accounts with a new `balances` row.
- `POST /api/money/banks/:id/import` previews with `imports.parse` and `apply(dry_run=True)`, then `…/commit` writes. `PUT /api/money/banks/:id/mapping` saves `sq_import_mappings`. 10 MB cap. Files are parsed on the server and never handed to Vega.
- `POST /api/money/import/finnamon` with `{ dry_run }` runs *Moving from Finnamon* (the drop folder, or the uploaded files).

The open or closed purse, the trend range and hidden amounts stay per-browser settings in `localStorage`.

## Providers: real costs and limits (checked 20 Nov 2026)

| | SimpleFIN Bridge | Plaid | File import | From Finnamon (copied DB) |
| --- | --- | --- | --- | --- | --- |
| Cost | **$15/yr or $1.50/mo** plus tax ([bridge home](https://beta-bridge.simplefin.org/)) | **Trial plan: free, 10 Production Items** (bank logins), US/Canada teams created on or after 15 Apr 2026; removing an Item doesn't free a slot ([billing](https://plaid.com/docs/account/billing/)). After that, Pay as you go ($0/mo plus per-use; rates shown only when you apply) or Growth. Transactions is a **monthly fee per Item** while its token exists; `/accounts/balance/get` is per call; `/accounts/get` is free | Free | Free (it uses the Plaid plan the keys are on) |
| Setup | Make a Bridge account, connect banks there, paste one setup token | A Plaid developer account and **Production access** (an application in the dashboard; older teams got Limited Production, which **can't reach Chase, Bank of America or Wells Fargo**, per [Plaid's glossary](https://plaid.com/docs/quickstart/glossary/)). Sandbox keys are free at once | Download a file from the bank | Copy `finnamon.db` and `secrets.toml` from the other Mac; a dry run, then one confirm |
| Banks | Up to **25 institutions** per account; which aggregator it uses underneath isn't stated | US/Canada on Trial; OAuth banks log in on the bank's site | Any | What Finnamon had, Plaid and its CSV banks alike |
| Freshness | Built for **daily** updates; **24 requests a day** per token, with a little leeway; over that the token is disabled ([developers](https://beta-bridge.simplefin.org/info/developers)) | Several times a day; up to 24 months of history | When you import | Then as Plaid |
| History per request | **90 days** at a time ([developers](https://beta-bridge.simplefin.org/info/developers)) | Full sync by cursor | The whole file | All of Finnamon's |
| Renew | Fix the login on SimpleFIN's site; a revoked token (403) needs a new setup token | **Update mode**: a link token from the access token. `PENDING_DISCONNECT` arrives 7 days before consent expires on some banks ([update mode](https://plaid.com/docs/link/update-mode/)) | Import a newer file | As Plaid |
| Remove | Delete the access URL; disconnect on SimpleFIN's page (no revoke call) | `/item/remove`, which also stops the Item's fee | Delete the account | As Plaid |

What Star Quest does with these limits:
- **SimpleFIN** is counted twice a day (07:40 and 13:00 by default), far under the quota, with 90-day windows for the first fill.
- **Plaid** balances come from `/accounts/get` after each sync, not the paid `/accounts/balance/get`.
- **The choose screen recommends:** Bring over from Finnamon when its files are in the drop folder; else SimpleFIN for most US households (least setup); Plaid for anyone who already has keys or wants intraday freshness.


## Build order (quest-sized)

S is about half a day of worker time, M is one to two days, L is several days. Every quest is one PR to Star Quest. The order puts your real data in first (M2), so every screen after it is built against the database you already have.

| # | Status | Quest | Size | Needs | Done when |
| --- | --- | --- | --- | --- | --- |
| M0 | Done (#135) | **Enforced worker ban** on `~/.star-quest/money`, with the same deny rules and hook on Vega. **In progress as its own quest; not repeated here.** | | | (its own quest) |
| M1 | Done (#137) | **The money store.** Finnamon's `001`–`015` copied into `server/money/migrations/` with `finnamon-migrations.sha256`; `store.js` (the ported runner, `tx`, settings and state helpers, owners filing) with the newer-database refusal; Star Quest's `100`–`104` migrations; `secrets.js` (the TOML subset, one writer, `0600`); `engines` `>=22.13`; the Finance package (install kind `builtin`: creates and removes `~/.star-quest/money/`, uninstall asks *keep or delete the money data*) and the *Home and money* region | M | M0 | A fresh store lists `001`…`015`, `100`…`104` in `schema_migrations`. A Finnamon-shaped fixture DB with data applies only `100`+ and keeps every row. A DB naming an unknown migration is refused untouched. Editing a copied migration fails a test. Node's schema matches the checked-in Python one |
| M2 | Done (#138) | **Bring your Finnamon DB.** *(Built: `server/money/import.js`, Settings → Money.)* The drop folder and the Settings picker, the staged read-only check, the dry run (plate and JSON report), backup, `VACUUM INTO` the store, the secrets merge (`[telegram]` left out, a conflicting client_id stops it), `sq_alerts_from`, cleanup of `import/`. No sync yet: the plate says the figures are as of the other Mac's last sync | S–M | M1 | On fixtures: a dry run reports the counts and changes no file; a real run leaves a store the runner accepts, `secrets.toml` at `0600` holding the items, and `import/` empty; an older Finnamon DB (at `012`) gets `013`–`015`; a newer one is refused with the message above. **You can run it on your real files the day it merges** |
| M3 | Done (#140) | **The purse and the accounts modal, on real tables.** *(Built: `server/money/networth.js`, `server/money/purse.js`, `public/purse.js`; checked against Finnamon's own Python in `test/fixtures/money/finnamon-networth.json`.)* `networth.js` (ported `net_worth`/`net_worth_history`, plus hidden and property history), `GET /api/money/purse` and `/accounts`, the closed and open purse (ledger, 3M/6M/1Y trend, G, the eye), the accounts modal (items grouped by provider, Expand all, search, needs-login first, hide/unhide into `sq_account_prefs`), the detail view, and the Financial accounts key reading `items` | M–L | M2 | With your imported DB, the purse's net worth equals `finnamon networth` on the other Mac for the same file (with nothing hidden), and the modal lists the same banks and accounts as Finnamon's Accounts window |
| M4 | Done (#141) | **Plaid sync, ported.** `plaid.js`, `sync-plaid.js` (`apply_page`, `sync_accounts` with `_warn_consent`, `sync_transactions`, `sync_recurring`, `sync_item`, `sync_all`), `sync_holdings`, the count timer, `backup.js`, and the proving sync added to M2's flow | M | M3 | Node versions of Finnamon's sync tests pass against a fake Plaid (mutation restart from `cursor_at_start`, `ITEM_LOGIN_REQUIRED` stored, a transient outage leaving status good, a posted row replacing its pending twin with its category edit). Your imported banks sync with no re-link |
| M5 | Done (#144) | **Linking, renewing and removing Plaid banks.** The keys form, Hosted Link with polling, the exchange, update-mode Reconnect (`start_update`, `reconnect`), `PENDING_DISCONNECT`/consent notes, `/item/remove` | M | M4 | Sandbox: link, renew after `sandbox_item_reset_login`, and remove each work from the plate. No secret ever appears in a response body |
| M6 | Done (#142) | **Vega's money tools.** Tools in `mcp.js` on Vega's list only, calling the ported functions (purse, transactions via `tx_now`, spend, recurring, alerts, resolve, settings/thresholds, rename/hide, categorize, aliases, budget suggest), the `finance` skill and the charter's Money section. **Built in M6** as `server/money/tools.js` (ten tools: `money_purse`, `money_transactions`, `money_spend`, `money_recurring`, `money_alerts`, `money_resolve`, `money_lines`, `money_account`, `money_rename`, `money_categorize`), with `budgets.js` (Finnamon's category, alias, threshold and alert-resolution bookkeeping), `triage.js`, `taxonomy.js` and `templates/finance/SKILL.md`. Budget suggest arrived with M8's `money_budgets` | M | M3 | A worker's tool list never has them (test). Every tool's output is capped and carries no `raw_json`, path or secret |
| M7 | Done (#145) | **Alerts.** `detect.js` with the copied, hash-checked detectors; Bulletin routing (rules as notes, needs-login and big charges as questions), only for alerts newer than `sq_alerts_from`, skipping hidden accounts and the by-hand item's `sync_health`; triage via Vega (`groups`, `set_verdict`, `_bump_attempts`); resolutions into `alerts.resolution` and `suppressions`; `sq_alert_posts` **Built in M7** as `server/money/detect.js` with `server/money/detectors/` (`finnamon-detectors.sha256`), `server/money/alerts.js` (posting, the triage hand-off, Done and answers back) and the `money_triage` tool | M | M4, M6 | On a fixture, detect inserts the same alert keys as Finnamon's `detect.run` for the same `as_of`, which proves the SQL is untouched. A second run posts nothing new, and an imported DB's old alerts never reach the Bulletin |
| M8 | Done (#147) | **Budgets.** `budgets.js` (the SQL strings verbatim) and `taxonomy.js`; the purse strip, the all-budgets modal, Manage with the picker writing `budget_selectors`, Uncategorized; `budget_pace` notes through M7. **Built in M8**: the math in `budgets.js` (checked against `finnamon budget overall`/`list`/`suggest` on `test/fixtures/money/finnamon-budgets.db`, made by `make-budgets.py`), `GET /api/money/budgets` and `/budgets/choices` (the picker) with `POST`/`PUT`/`DELETE` behind the Origin check, the strip and modal in `public/purse.js`, Vega's `money_budgets` (list, overall, one, suggest) and `money_budget` (set, remove), and the over-budget note naming the budget's biggest merchants. Until M9's ledger, Uncategorized opens a list by merchant in the modal | M | M3, M7 | On fixture months, Overall counts a charge two budgets share once, a mid-month limit change shows in `budget_limit_history`, and the figures equal `finnamon budget overall` on the same DB |
| M9 | Done (#149) | **Ledger modals and by-hand.** `/ledger/:kind` over `tx_now`, the category picker (`tx_category_set` / `tx_merchant_rule`); the fifth Add an account choice; `properties.js` with `sq_property_meta` and the value line from `sq_property_values`; cash and loans as `manual:by-hand` accounts; the Property modal; the yearly `asset_stale` note (a Star Quest detector). **Built in M9**: `server/money/properties.js` (Finnamon's `properties.py` ported, plus `sq_property_meta`, the history from `sq_property_values`, and cash and loans as `manual:by-hand` accounts whose `balances` rows are their history), `server/money/ledger.js` (`GET /api/money/ledger/:kind`, and `PUT /api/money/transactions/:id/category` through `tx_category_set` or `tx_merchant_rule`), `POST /api/money/assets`, `POST /api/money/assets/:id/value` and `DELETE /api/money/assets/:id`, `server/money/asset-stale.js` (run after `detect.run` in the count, kept out of `detectors/` and `finnamon-detectors.sha256`), the ledger and Property modals, the picker in the ledger and the detail view, the By hand group's pencil, and Vega's `money_value` (list, set) for "the house is about 655 now". Uncategorized opens a ledger of every account (`/ledger/all?uncategorized=1`), since the strip counts card charges too | M | M3, M7 | A value set through Star Quest, or one already in Finnamon's `properties`, shows in the history. Cash lands in Cash and a family loan in Liabilities |
| M10 | Done (#146) | **File import.** `imports.js` (the ported `parse`/`apply`, the identical `import:` ids), the column-matching step and `sq_import_mappings`, preview then commit, `sq_imports`, OFX/QFX, the By file group with *last imported* and **Import**, the `file_stale` note **Built in M10** as `server/money/imports.js` and the Backpack's Import plate (`public/purse.js`); the `file_stale` note is Finnamon's `sync_health` import alert, routed by M7 | M | M3 | Re-importing a CSV that Finnamon already imported into the same account adds 0 rows. A changed header asks for the columns again |
| M11 | Done (#148) | **SimpleFIN, as an additional adapter.** Claim (setup token → access URL in `[simplefin]`), `/accounts` with 90-day windows, `simplefin:` items as `source='manual'` with `sq_items`, amounts flipped to Plaid's sign, `simplefin:<account>:<id>` transaction ids, status and staleness, and the bank-list pre-check on Add an account | M | M4, M7 | Against a fake Bridge: one claim, two counts a day, a 403 asks for a new setup token, and nothing exceeds 24 requests a day |
| M12 | Done | **Remove, uninstall, docs.** Remove a bank (keep or delete history; `/item/remove` for Plaid; for SimpleFIN, a pointer to its site), uninstall Finance, DESIGN.md/PRODUCT.md (Purse, Gold, Financial accounts; the Backpack section; the Purse's accent rule; the debt hatch) | S | M5, M11 | Removing a bank leaves no token in `secrets.toml`. Uninstall with *delete* leaves no `~/.star-quest/money/` |
| later | Not started | **Fetch it with me** (Vega driving a signed-in browser to a bank's download page; Finnamon's `import --browser` is the reference) | M | M10 | Its own security review first |

Order of value:
- M0 is worth having today.
- M1 and M2 put your real database in.
- M3 shows it.
- M4 keeps it current.
- M6 to M8 make Vega useful with it.
- The rest widen what can be connected.

## Assumptions I made

- **"Gold" is a word, not a colour.** The coin is drawn in the accent (silver in the default Space grey), keeping the One Hue Rule. See open question 1.
- **Net worth counts every account** unless you hide it, as Finnamon's `net_worth` does (minus mirrors). Property is your estimate, from `properties`.
- **One household user.** Finnamon's owners and partner (over Telegram) come over as data, but Star Quest has one sign-in and shows every account.
- **Whose an account is** (2026-11-25, after the user's "which accounts are mine and which are Sam's"). Read as Finnamon's dashboard reads it: `accounts.owner` is a member's key or `joint`, named by `owners.display_name` (else the key, capitalised) or *Joint*. Shown only when the household has two or more members or an account that isn't the one member's, as Finnamon's Accounts window shows it only with two or more. The accounts window puts the name after the type and last four on each row and offers *Everyone · each owner · Joint* beside the hidden toggle to narrow the list (bank headings and net worth stay the household's); an account's detail has an *Owner* choice of every member and Joint. A change is `finnamon account owner`'s write, `UPDATE accounts SET owner=?, owner_before_merge=NULL` on the account (a mirror is left as it is, as Finnamon leaves it), through `POST /api/money/accounts/:id/owner` or `money_account`'s `owner`. A sync never rewrites `owner` on an account it already has, so the choice sticks. No Star Quest table: the owner is Finnamon's own column. New banks are still filed under the first member (`owners.filing`); the Add an account done plate says whose.
- **The schedule:** counts at 07:40 and 13:00. The alert lines are Finnamon's settings (in an imported DB, the values you already set; on a fresh one, Finnamon's defaults), editable through Vega.
- **Names:** the package is called **Finance** (the brief's "Finance (Money)"), and the Bulletin project is **Money**.
- **v2.1 choices:** the purse is closed by default and remembers its state per browser, not per account on the server. Its key is **G** (for gold), unused elsewhere. The trend shows only net worth, weekly, 6M by default. Shares are of total assets, as in Finnamon. The modal's banks are collapsed by default, sorted needs-login first and then A to Z. "15 banks, 38 accounts" counts hidden accounts too, with *(3 hidden)* beside it; net worth and the ledger leave them out. Hiding is per account, never per bank (removing a bank is the bank-sized action). The Finnamon *Group by Bank / Type / Owner* switch is left out: one household, and search covers "show me the cards".
- **Impeccable:** the impeccable skill was not available to the worker session that drew the mocks, so that design pass was done by hand against DESIGN.md. Checked: one hue, no status colours, debt in words plus a hatch, no accent on bare paper, plates for what's said and paper for what's written, the Label and mono styles, the existing overlays reused, 2.75rem touch targets, no sideways scroll at 390px.
- **v2.2 choices:**
  - "Close to the limit" is 85% or more, and the purse shows at most four such budgets. The pace tick assumes even spending through the month.
  - Over budget is a **note**, not a question, posted from `budget_pace`'s alerts.
  - The by-hand **Cash** kind counts in the Cash row. A **loan someone holds** is money *you* owe a person, so it counts in Liabilities (open question 11).
  - The yearly reminder groups everything due in one week into one note.
  - A By file bank's age is measured from its newest transaction.
  - CSV columns are remembered per bank and file header.
  - A new budget limit follows Finnamon: `budget_limit_history` records the change, and `monthly_spent` takes the limit in effect at a month's end, so a change counts for the whole month it's made in.
- **v2.3 choices (porting Finnamon):**
  - **The store is named `finnamon.db`**, in `~/.star-quest/money/`.
  - **Star Quest's migrations start at `100`** so Finnamon can keep numbering.
  - **No Finnamon table is altered**, so additions are side tables.
  - **Non-Plaid items use `source='manual'`**, with `sq_items` saying which kind.
  - **`secrets.toml` keeps Finnamon's layout** rather than v2's `secrets.json`.
  - **Budgets, rules, aliases, settings and property values come over** with the database, where v2.2 had said budgets wouldn't be copied. They're in the file, so there is nothing to copy.
  - **Finnamon's old alerts are not re-posted.**
  - **Recurring detection for SimpleFIN and file accounts is new work**, left out of the first build.
  - **This plan's checks ran against a database made by Finnamon's runner in a scratch folder, not your real one**, which lives on the other Mac. M2's dry run is the first look at the real one.

## Open questions for you

1. **Gold in the One Hue world.** Keep the coin in the accent (silver by default), or allow one "Purse Gold" exception, the way Evidence Green is one?
2. **Money text and Anthropic.** Balances, merchants and amounts reach Vega's context when it answers or triages, and so go to Anthropic like everything Vega reads. OK? (The alternative is answers built by the server with Vega seeing only totals, which makes for much weaker answers.)
3. **Secrets on disk.** A `0600` file, as Finnamon and the rest of `~/.star-quest` do, or the macOS Keychain? The Keychain is stronger against a stray read, but ties Star Quest to macOS, prompts on first use, and breaks the straight copy of `secrets.toml`.
4. **Finnamon on the other Mac.** After the proving sync, stop it (`finnamon install --uninstall`, recommended), or keep both running? Both can sync the same Plaid items at no extra cost, but alerts come twice, edits don't cross over, and removing a bank in either removes it for both.
5. **Your Plaid plan.** Is the Plaid team whose keys are in Finnamon's `secrets.toml` on Trial, Limited Production or a paid plan? Star Quest will keep using those same keys, and the plan decides whether Chase-style OAuth banks can be linked later.
6. **Hide amounts by default** on the phone, or over the Tailscale remote?
7. **A partner.** Does anyone else need the alerts that Finnamon's Telegram gave them? Their owner rows come over; Star Quest has nowhere to send to them yet.
8. **The purse's default.** Closed (as drawn) or open the first time, then remembered?
9. **Group by type** in the accounts modal (all cards together across banks), as Finnamon has, or is search enough?
10. **Budgets in the purse, always?** The strip shows whenever the purse is open and at least one budget exists. Would you rather it had its own fold, or showed only when something is close?
11. **"A loan someone holds."** Drawn as money you owe a person (Aunt Rosa holds the loan). If you also want loans you've made to others, that's a sixth kind, *Money someone owes you*, counted as an asset.
12. **Fetch it for me.** Is Vega driving a browser on your bank's site, while you're signed in, something you'd use? It needs its own security review before it's built.
13. **Your Finnamon version.** Which version is the other Mac on? Anything at or below v0.58 (migration `015`) brings over today. A newer one needs its migrations copied into Star Quest first, and the check will say so.
