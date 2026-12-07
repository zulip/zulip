---
name: self-review
description: "Zulip's self-review checklist. Use when you believe a branch is complete, before presenting the work or opening a PR."
---

# Self-review

Review the branch the way a Zulip maintainer would, before anyone
else spends time on it.

## 1. Review

If you have the `/code-review` skill, run it at high effort on the
branch's commit range, and use its findings as the starting point
for the report in step 2.

Otherwise, read the whole diff again from the start, and write down
what you find before you look at your own notes or plan. Look for:

- **The closest existing example.** Compare with the most similar
  existing model, setting, endpoint or event: API documentation and
  changelog, events, data export and import, help center, tests.
  Each difference needs a reason.
- **Tests.** Would each test fail without the change? Which cases
  have no test?
- **Comments and commit messages.** Keep only comments that explain
  a non-obvious "why", and check that each describes the code as it
  is now. Check each claim in the commit messages against the diff.

## 2. Report

List the problems to fix before review, most serious first: behavior
bugs, then missing tests, then documentation, then the rest. For
each, give `path:line`, the problem in one sentence, and how you know
(the grep, the code path, or an input that breaks it). Report at most
8; name any further minor issues in one line at the end. If a commit
message explains a choice, ask about it instead of reporting it as a
bug.

Then fix what you can.

## 3. Checklist

- [ ] The PR addresses all points described in the issue
- [ ] All relevant tests pass locally
- [ ] Names (functions, variables, tests) are clear and greppable
- [ ] Each commit is a minimal coherent idea
- [ ] No debugging code remains
- [ ] Type annotations are complete and correct
- [ ] User-facing strings are tagged for translation
- [ ] User-facing error messages are clear and actionable
- [ ] No secrets or credentials are hardcoded
- [ ] Documentation is updated if behavior changes
- [ ] Security audit of changes. Always check for XSS in UI changes
      and for incorrect access control in server changes.
- [ ] The PR description's "How changes were tested" lists commands a
      reviewer can re-run, screenshots from `/visual-test` for UI
      changes, and what wasn't tested.
