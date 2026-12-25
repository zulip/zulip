---
name: git-rebase
description: "Squash fixups into earlier commits, reorder commits, or reword commit messages, without needing an interactive editor."
---

# Git Rebase (Non-Interactive)

Since `git rebase -i` requires an interactive editor, use
`GIT_SEQUENCE_EDITOR` to supply the todo list via a script:

1. **Updating the HEAD commit:** If the commit you need to modify is
   already at HEAD, just use `git commit --amend` directly. The
   fixup+rebase workflow below is only needed for non-HEAD commits.

2. **Squashing fixups into existing commits:** Create fixup commits with
   `git commit --fixup=<target-hash>`, then write a shell script that
   writes the desired todo (with `pick` and `fixup` lines in order) to
   the file named in its first argument, and run:

   ```bash
   GIT_SEQUENCE_EDITOR=/path/to/todo-script.sh git rebase -i <base>
   ```

   If the todo only needs to move each fixup next to its target, skip
   the script and use `--autosquash`. Before Git 2.44, it does nothing
   without `-i`:

   ```bash
   GIT_SEQUENCE_EDITOR=true git rebase -i --autosquash <base>
   ```

3. **Rewording commit messages:** Commit or stash any uncommitted
   changes, which `git reset --hard` would discard. Use
   `git format-patch` to export commits as patch files to a new
   directory outside the repository, edit the message headers in the
   patch files, then reapply:

   ```bash
   git format-patch <base> -o <new-directory>
   # Edit the commit message in each <new-directory>/000N-*.patch file
   # (the message is between the Subject: line and the --- line)
   git reset --hard <base>
   git am <new-directory>/*.patch
   ```
