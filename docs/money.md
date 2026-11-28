# Money (optional)

Star Quest can show your money in the Backpack and answer money questions through Vega: net worth, balances, spending, recurring charges, budgets and alerts. It is off until you turn it on, and it is **read only**: nothing in Star Quest can move money.

## Turn it on

On the **Skills** page, install the **Finnamon** package, in the Finance region (it is built in: nothing is downloaded). The Backpack then shows the Purse (your net worth and what makes it up) and a **Financial accounts** key, where you add banks:

- **Plaid**: your own Plaid keys, then each bank's login through Plaid's Hosted Link. Counted on a timer.
- **SimpleFIN Bridge**: paste a setup token; Star Quest swaps it for an access link and counts twice a day.
- **By file**: import a CSV, OFX or QFX statement; Star Quest asks for the columns once per layout.
- **By hand**: a number you keep, such as a house or a car.

Vega gets its money tools (`money_purse`, `money_transactions`, `money_spend` and the rest) while Finnamon is installed, and posts new logins and unusual charges to the Bulletin under Money.

## Where it lives

The money store is a [Finnamon](https://github.com/bill10/finnamon) database in `~/.star-quest/money/` (folder 0700, files 0600), with the bank keys in `secrets.toml` beside it. Star Quest's store code is a port of Finnamon's, and its schema migrations and detectors are copied from Finnamon (MIT; see [THIRD_PARTY.md](../THIRD_PARTY.md)), so a database made by Finnamon opens as is.

**Bring a Finnamon database over:** with Finnamon installed, **Settings → Money** takes a `finnamon.db` and `secrets.toml` from another computer (or put them in `~/.star-quest/money/import/`). It checks a copy first, backs up, migrates and keeps your banks, history and budgets, with no new logins.

## Who can read it

Workers never: every worker's Claude Code settings deny the money folder, `~/.finnamon` and Star Quest's own secrets, and a hook refuses any tool call that reaches them. Vega reads money only through Star Quest's own tools, never the files. Workers run as your user, so this is defence in depth, not isolation ([ARCHITECTURE.md](ARCHITECTURE.md#money)).

What leaves your computer: requests to Plaid or SimpleFIN for the banks you added, and the answers Vega gives (which go through Claude like everything Vega says).

## Turn it off

Uninstall **Finnamon** on the Skills page. Keep leaves the store locked in place; Delete removes it whole, and can disconnect your banks at Plaid first.
