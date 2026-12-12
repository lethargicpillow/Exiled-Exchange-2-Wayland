# AI-assisted development policy

This policy applies **only to the independent KDE Wayland fork** at [lethargicpillow/Exiled-Exchange-2-Wayland](https://github.com/lethargicpillow/Exiled-Exchange-2-Wayland). It does not replace the [upstream AI policy](https://github.com/Kvan7/Exiled-Exchange-2/blob/v0.16.5/AI_POLICY.md) or imply that upstream accepts AI-assisted contributions.

This fork permits AI-assisted development, including code generation, agents, review, testing and documentation. AI assistance was used to develop the KDE Wayland compatibility changes. The port is a technical compatibility and maintenance effort; it does not introduce an AI-powered price checker, an LLM service or a runtime AI requirement.

## Contribution requirements

- The contributor is responsible for understanding, reviewing and maintaining the entire change, including generated code. Do not submit unreviewed output.
- Explain the problem, scope and rationale. Disclose substantive AI assistance in the pull request or change description; ordinary completion need not be listed line by line.
- Add meaningful regression tests for bug fixes, run relevant tests, and distinguish real KDE/PoE2 acceptance from mocked or synthetic checks. Report failures and untested environments accurately.
- Review security boundaries, permissions, dependency changes and license obligations. Never include secrets, session tokens or private logs.
- Keep changes focused on the technical problem. Do not add unnecessary dependencies, broad rewrites or runtime AI functionality as part of an unrelated fix.
- Preserve upstream copyright and attribution. Follow the MIT license for the fork and the separate licenses of bundled components.

## Upstream

We respect upstream maintainers' development and review policies. AI-assisted changes in this fork are not represented as upstream-approved contributions. Do not submit this fork's AI-assisted changes to upstream unless the upstream maintainers explicitly agree and their contribution rules are satisfied.

The released application and support for this fork are independent of upstream. Report fork-specific problems in the [fork's issue tracker](https://github.com/lethargicpillow/Exiled-Exchange-2-Wayland/issues).
