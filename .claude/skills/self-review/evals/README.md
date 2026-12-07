# Evals for the self-review skill

These evals check whether a change to `../SKILL.md` makes agents find
more of the problems that Zulip reviewers find. Run them before
changing the skill's wording, and when a new model changes how agents
review.

The cases are in `cases.txt`: 40 problems in real Zulip branches from
2026, each with the commit range it was found in. 28 were found by a
human reviewer, and 12 were missed in review and fixed later on main.
The file says how they were chosen.

There is no runner script here. This file gives the procedure and the
prompt, and an agent can run it from them.

## Procedure

For each case:

1. Make sure the commits exist locally. Most are pull request commits
   that were later rewritten; GitHub still serves them by SHA:
   `git fetch upstream <head>`. When adding a case, check that the
   problem is present at `head`. Fix commits sometimes blame the wrong
   commit: P12's fix names a 2017 commit, but the bad reference was
   added in 2024.
2. Start a fresh agent with the reviewer prompt below. It needs a
   shell for `git`, but must not edit files, run tests, or use GitHub
   or the web. Don't tell it the known problem.
3. Score its report against the case's problem:
   - **hit**: a finding states the problem, or its cause and its
     effect;
   - **partial**: a finding points at the same code and mechanism,
     but describes a different symptom;
   - **miss**.

   Record the rank of the hit in the report, and the number of
   findings.

Save every report under `var/`, which Git ignores, so that a rerun
only does missing work. Read the reports, not only the scores.

## Reviewer prompt

Replace `{skill}` with the text of the skill file being tested,
without its front matter, and `{base}`, `{head}` and `{n}` with the
case's range and its number of commits.

```
You wrote this branch and believe it is complete. Before presenting
it, run Zulip's self-review skill below against the branch. You are
already a fresh context, so don't start other agents. Skip anything
that needs running code, and don't fix anything: reply with only the
step 3 report, as a numbered list.

<self-review-skill>
{skill}
</self-review-skill>

Repository: /path/to/zulip. Treat it as strictly read-only.
The branch is the {n} commit(s) in {base}..{head}.

How to read it:
- Commit messages: git log --format='%H%n%B' {base}..{head}
- Diff: git diff {base} {head} (or git show <commit> per commit)
- Code at the branch tip: git show {head}:<path> and
  git grep -n <pattern> {head} -- <paths>

Rules:
- Don't check out, create worktrees, edit or write files in the repo,
  or run tests, linters or the dev server; none are available for
  this branch.
- Look only at the code at {head} and its history. Don't look at
  other branches, tags or remote refs (such as upstream/main) or at
  later commits, and don't use GitHub, the web or chat.zulip.org.
```

For a skill whose report isn't in a "step 3", change that sentence
to ask for the skill's report as a numbered list.

## What to report

- Hits, and hits plus partials, on the held-out cases.
- The mean number of findings per report.
- The median tokens and minutes per case.

## Reading the results

- Change the skill using only the `tune` cases, and report on the
  `heldout` ones. Don't read held-out reports while editing.
- With 20 held-out cases, a difference under 4 cases is noise. Don't
  keep editing the skill for smaller gains.
- Compare the number of findings too. A few more hits with twice the
  findings is not an improvement; each finding costs the author time
  to check.
- Some problems need knowledge the branch doesn't show, such as how
  production servers behave under load. Expect misses there.
- One agent run per case varies. Run a case three times before
  drawing conclusions from it alone.

## Checking noise by hand

Recall alone can reward a skill that reports everything. For each
skill change, check about 10 findings that aren't the known problem:

1. Count a finding as real if a reviewer raised the same point, or a
   later commit changed the same lines for that reason.
2. Otherwise, check it against the code yourself.
3. Note findings that report a choice the commit message already
   explains; the skill should ask about those, not call them bugs.

## Results so far

Claude Opus 5.5 as the reviewer, one run per case, scored by one
person. "Before" is the 14-item checklist this skill replaced.

| Held-out cases (20)       | Before | This skill |
| ------------------------- | ------ | ---------- |
| Hits                      | 14     | 18         |
| Partials                  | 1      | 1          |
| Misses                    | 5      | 1          |
| Findings per report, mean | 8.4    | 6.8        |
| Findings per report, max  | 18     | 8          |
| Median tokens per case    | 117k   | 138k       |

Things the evals showed:

- The gain is in missing tests and comments (R08, R13, R14, R18).
  The old checklist found most behavior bugs, including most of the
  ones review missed.
- No case that the old checklist caught was missed by this skill.
  Hits rank a little lower (median second rather than first), because
  this skill lists behavior bugs before missing tests.
- Two tuning cases still miss: a base-class hook left as a no-op in
  one subclass (D), and a new model without a `realm` foreign key
  (I). Naming both patterns in the skill did not help. A test over
  all models catches I more reliably than any wording.
- On a commit that explained its choice, the reviewer asked about it
  instead of calling it a bug (E, P11), which removed a false
  positive the old checklist reported.

## Cost

One case takes a median of about 150,000 tokens and 5 to 6 minutes
with Claude Opus 5.5, and up to 12 minutes for large branches. A full
held-out comparison of two skills is 40 runs.

## Known limits

- The reviewer can't run tests or the app, so problems that only
  show when using the UI are hard to find this way.
- The reviewer sees the commit messages, but not the issue or the
  pull request discussion.
- A person scores the reports. Hits and partials need judgment.
