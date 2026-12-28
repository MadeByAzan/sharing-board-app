# Security

Found a security problem? Please report it privately, not in a public issue.

Use GitHub's private vulnerability reporting: https://github.com/madebyazan/sharing-board-app/security/advisories/new
(or the "Report a vulnerability" button on the repository's Security tab).

Please include what you did, what happened and what you expected. I'll reply there.

Some things are known and by design. They are listed under "Security and privacy" in the [guide](docs/guide.md#security-and-privacy):

- Unless the owner sets a password, anyone with the board's link can see, download and add items.
- The adult content and link checks run in the browser, so a direct call to the API skips them.
