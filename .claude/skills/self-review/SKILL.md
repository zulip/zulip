---
name: self-review
description: "Zulip's self-review pass and checklist. Use when you believe a branch is complete, before presenting the work or opening a PR."
---

# Self-review

Review the branch the way a Zulip maintainer would, before anyone
else spends time on it. The corrections that cost reviewers the most
are missed behavior, missing test cases and misleading comments, so
the pass below looks for those first.

## 1. Read the branch fresh

If you can start a subagent, give it only the branch's commit range
and this file, and ask it for the report in step 3. Otherwise, re-read
the whole diff from the start, and write down your findings before
you look at your own notes or plan. Review each commit, then the
branch as a whole.

## 2. What to look for

For every function, setting, field, hook or event that the branch
adds, changes, renames or removes:

- **Every use of it.** `git grep` the name. Check each caller,
  subclass and override, template, documentation page and test, and
  the web app's schemas for data the server sends. A base-class
  default or no-op hook often means another subclass needs the same
  change. A removed or renamed name must have no uses left.
- **The closest existing example.** Find the most similar existing
  model, setting, endpoint or event, and compare: a `realm` foreign
  key and indexes on models, API documentation and changelog, events,
  data export and import, help center, tests. Each difference needs
  a reason.
- **Inputs at the edges.** Empty values (`""`, `{}`, `[]`, `0`) as
  well as `None`; letter case; relative and absolute URLs; text typed
  or pasted in the middle of an input, not only at the end;
  deactivated, deleted or remote objects; another realm's data. When
  code sorts input by a rule like "any X containing Y", look for a
  realistic input that the rule gets wrong.
- **Who can do it.** List the combinations of role (owner, admin,
  member, guest), group settings and server-level overrides that
  affect the change. Check the code and the tests for each.
- **Timing.** Two requests at once; an async response that arrives
  after the user changed or removed something; a permission or
  setting that changes while a request is in flight; a transaction
  that can run longer than the request timeout.
- **Cost.** Queries inside loops, extra queries for data the caller
  already has, and work or concurrency that grows with the size of
  the organization or the server.
- **Tests.** Does each test run the real code path, rather than a
  mock or a setup that skips it? Would it fail without the change?
  Which of the cases above has no test?
- **Comments and commit messages.** Keep only comments that explain
  a non-obvious "why". Check that each describes the code as it is
  now, not the code it replaced or how other code happens to work.
  Check each claim in the commit messages against the diff.

## 3. Report

List the problems to fix before review, most serious first: behavior
bugs, then missing tests, then documentation, then the rest. For
each, give `path:line`, the problem in one sentence, and how you know
(the grep, the code path, or an input that breaks it). Report at most
8; name any further minor issues in one line at the end. If a commit
message explains a choice, ask about it instead of reporting it as a
bug.

Then fix what you can.

## 4. Checklist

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
