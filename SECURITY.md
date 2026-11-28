# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub: on this repository's **Security** tab, choose **Report a vulnerability** ([private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)). Don't open a public issue for it. Say what you found, how to reproduce it, and what it lets someone do. You'll get an answer within a week.

Don't include real tokens, keys or personal data in a report; made-up ones show the problem just as well.

## Threat model, in short

- The server listens on 127.0.0.1 only; every page, API call and the WebSocket want a per-start token, kept in an HttpOnly, SameSite=Strict cookie. Remote devices get in only through Tailscale Serve (tailnet only, never Funnel) with a separate sign-in token.
- Vega and the workers run Claude Code without permission prompts, as your user. Star Quest's guard keeps them off its secrets and the money store, but it is defence in depth, not a sandbox: anyone who can run code as your user is out of scope.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#safety) has the details.
