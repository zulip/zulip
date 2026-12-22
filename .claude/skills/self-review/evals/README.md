# Evals for the self-review skill

These evals check whether a change to `../SKILL.md` makes agents find
more of the problems that Zulip reviewers find. Run them before
changing the skill's wording, and when a new model changes how agents
review.

The cases are in `cases.txt`: 40 problems in real Zulip branches,
each with the commit range it was found in. 28 were found by a
human reviewer, and 12 were missed in review and fixed later on main.
The file says how they were chosen.

There is no runner script: an agent can run the evals from this file.

## Procedure

First, save each case's commit messages, diff and diffstat, and later
every report, under `var/`, which Git ignores.

Then, for each case:

1. Make sure the commits exist locally. Most are pull request commits
   that were later rewritten; GitHub still serves them by SHA:
   `git fetch upstream <head>`. When adding a case, check that the
   problem is present at `head`.
2. Start a fresh subagent with the reviewer prompt below, on the
   model being tested. Don't tell it the known problem. Turn off its
   auto memory, which can mention the pull requests used as cases.
3. Give all the reports for the case to one judge subagent, under
   random labels so that it can't tell which skill wrote which. It
   scores each report against the case's problem:
   - **hit**: a finding states the problem, or its cause and its
     effect;
   - **partial**: a finding points at the same code and mechanism,
     but describes a different symptom;
   - **miss**.

   It also records the rank of the hit and the number of findings.

Check some of the judge's scores by hand, and read the reports, not
only the scores. Take each run's tokens and time from the usage that
the subagent tool reports. About 55k tokens of every run is fixed
context.

## Reviewer prompt

Replace `{skill}` with the skill file being tested, without its
front matter, and the other placeholders with the case's range,
number of commits and saved files.

```
You wrote this branch and believe it is complete. Before presenting
it, run Zulip's self-review skill below against the branch. Skip
anything that needs running code, and don't fix anything: reply with
only the skill's report, as a numbered list.

<self-review-skill>
{skill}
</self-review-skill>

Repository: /path/to/zulip.
The branch is the {n} commit(s) in {base}..{head}.

These files were prepared for you:
- Commit messages: {log}
- Full diff: {diff}
- Diffstat: {stat}

For anything else, use git:
- One commit: git show <commit>
- Code at the branch tip: git show {head}:<path> and
  git grep -n <pattern> {head} -- <paths>

Rules:
- Don't check out, create worktrees, edit or write files in the repo,
  or run tests, linters or the dev server; none are available for
  this branch.
- Look only at the code at {head} and its history. Don't look at
  other branches, tags or remote refs (such as upstream/main) or at
  later commits, and don't use GitHub, the web or chat.zulip.org.
- Don't read the working tree's files: they are a different version.
  In particular, don't read .claude/skills/self-review/ or var/.
- Don't use the Skill tool or start agents.
```

When the skill being tested runs `/code-review`, change the last
rule to allow `/code-review` and the agents it starts.

## Reading the results

- Change the skill using only the `tune` cases, and report on the
  `heldout` ones. Don't read held-out reports while editing.
- Rerunning the same skill changed the score of 4 of the 20 held-out
  cases, so a difference under 4 is noise. Don't keep editing the
  skill for smaller gains.
- Compare the number of findings too. A few more hits with twice the
  findings is not an improvement; each finding costs the author time
  to check.
- Some problems need knowledge the branch doesn't show, such as how
  production servers behave under load. Expect misses there.

## Checking noise by hand

Recall alone can reward a skill that reports everything. For each
skill change, check about 10 findings that aren't the known problem:

1. Count a finding as real if a reviewer raised the same point, or a
   later commit changed the same lines for that reason.
2. Otherwise, check it against the code yourself.
3. Note findings that report a choice the commit message already
   explains; the skill should ask about those, not call them bugs.

## Results so far

Claude Opus 5.5 on the 20 held-out cases, scored by a blind judge
agent. "Checklist" is the 14-item checklist this skill replaced, and
"review steps" is this skill without `/code-review`. Rows with two
numbers are two runs.

| Skill                  | Hits   | Partials | Misses | Findings, mean | Tokens, median | Minutes, median |
| ---------------------- | ------ | -------- | ------ | -------------- | -------------- | --------------- |
| None                   | 11     | 7        | 2      | 8.2            | 66k            | 0.8             |
| Checklist              | 12     | 4        | 4      | 6.9            | 68k            | 0.9             |
| Review steps           | 13     | 4        | 3      | 6.1            | 72k            | 0.9             |
| `/code-review`, medium | 13     | 2        | 5      | 5.3            | 62k            | 1.5             |
| `/code-review`, high   | 18, 15 | 0, 2     | 2, 3   | 5.7, 5.8       | 66k            | 2.6             |

Claude Opus 5.6 on the same cases, with the current skill, which runs
`/code-review` at high effort. "Effort" is the reviewer's own effort
level. Each row is one run, scored twice by an Opus 5.5 judge that saw
the reports and the diff but had no tools. The two scorings differed
only on R18.

| Effort | Hits   | Partials | Misses | Findings, mean | Tokens, median | Minutes, median |
| ------ | ------ | -------- | ------ | -------------- | -------------- | --------------- |
| Medium | 16, 16 | 2, 1     | 2, 3   | 6.4            | 108k           | 2.3             |
| High   | 16, 16 | 2, 1     | 2, 3   | 5.9            | 118k           | 2.9             |

Both efforts found the same 16 problems, so use medium, the default.
That is no better or worse than Opus 5.5, which found 18 and 15 in two
runs. The effort level of the Opus 5.5 runs wasn't recorded.

Things the evals showed:

- `/code-review` was the only version that stated the problem in P11,
  in all three of its runs. The other versions pointed at the right
  code but described another symptom.
- An earlier version listed patterns to look for, several taken
  from held-out cases. It found 15 and 14, about as many as the
  review steps without them.
- No version reliably caught a misleading comment (R12, R18). Opus 5.6
  missed those and R08, a test that doesn't exercise its intended
  path.

## Cost

Large branches take up to 6 minutes per reviewer run. With Opus 5.6,
a run takes about 110,000 tokens, and up to 250,000 on the largest
branch. A judge run takes about 55,000 tokens. A held-out comparison
of two skills is 40 reviewer runs and 20 judge runs.

## Known limits

- The reviewer can't run tests or the app, so problems that only
  show when using the UI are hard to find this way.
- The reviewer sees the commit messages, but not the issue or the
  pull request discussion.
- An agent scores the reports. Hits and partials need judgment, and
  two judges can disagree on a borderline case such as R18.
