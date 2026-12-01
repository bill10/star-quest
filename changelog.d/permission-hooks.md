---
bump: minor
---
### Added

- **A worker's permission asks on its quest card, with Allow and Deny.** Workers now run Claude Code's own PermissionRequest hook: when Claude Code asks permission (an `ask` rule in a repo's `.claude/settings.json`, some MCP tools), the card shows the tool and what it would touch, and Allow or Deny goes straight back to the worker. Nothing is ever allowed without your press; after 5 minutes the card falls back to Claude Code's own prompt and its keys, as before.
- **Claude Code's Notification hook as a "waiting on a question" signal, for Vega and workers.** A question the screen reading doesn't recognise still makes the card say Needs input (and Vega's status say it is stuck), with a line to answer it in the terminal. Screen reading stays for the dialogs no hook reports (folder trust, the Bypass Permissions warning, usage limits, login, auto-compact), and an ask both see shows once.
