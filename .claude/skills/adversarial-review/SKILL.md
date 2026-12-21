---
name: adversarial-review
description: Review a pull request the way this project does it - independent reviewers look for real problems, other agents try to disprove each one, and the survivors are posted on the PR and fixed with tests. Use on every PR before reporting it ready, or when asked to review a PR.
---

# Review a pull request adversarially

Three jobs, done by different agents, so that nobody judges their own work:

| Who | Does |
|---|---|
| **Reviewers** (step 2) | Find problems |
| **Challengers** (step 3) | Try to disprove each one |
| **You**, running this skill | Pass findings between them, post what survives, fix it |

You often wrote the change, so you don't get to drop a finding because you disagree with it. Give
your reason to its challenger and let them decide.

If you were only asked to review someone else's PR, stop after step 4.

## 1. Set up

The PR has to exist, because the findings go on it. Push everything, then:

- Note the PR number and the commit you're reviewing
  (`gh api repos/sskirby/kirby-melee/pulls/<number> --jq .head.sha`).
- Write the briefing for the second reviewer: what the change is for, how it works, what must stay true,
  and where you'd attack it (the orders of events, ships, screen sizes or slow networks it may not have
  thought of). Give facts and places to look, not your belief that something is fine.

Reviewers and challengers run code to prove things. Each works in its own checkout, never yours:
`git fetch origin pull/<number>/head`, then `git worktree add --detach .claude/worktrees/<name> <sha>` and
`npm ci` there. Remove the worktrees when you finish.

## 2. Find

Run two reviewers, without showing either the other's findings:

1. **The built-in `code-review` skill**, at high effort, on the PR by number:
   `/code-review high <number> --include-pre-existing`. Always give the number: without one it may review
   a different PR. Leave out `--comment` and `--fix`, since nothing has been challenged yet.
   If you don't have that skill, give a fresh agent the PR number and ask it for bugs and broken
   `CLAUDE.md` rules in the diff and the code it touches, with no briefing.
2. **A fresh agent with your briefing**, told to break the change: run it, try the cases in the
   briefing and others it thinks of, and check that each new test fails when the code it covers is undone.

A PR with no code gets the same two, but the second one *uses* what was written: follows the skill or
the instructions cold, and checks each command and claim against the repository.

Ask each for: the file and line, what goes wrong, the exact steps or inputs that cause it, and whether
`main` does it too. Older bugs count. Matters of taste don't.
Ask them to report everything they believe is real and leave the weeding to step 3.

## 3. Challenge

Merge duplicates, then give every finding to a **new agent that didn't find it and didn't write the
change**. One agent may take a few findings about the same code. Give it the claim, the place and the
steps, and any objection of yours, marked as yours. Ask it to try to prove the finding wrong, by running it where that's possible, and
to answer with one of:

- **Stands**: it reproduced the problem, or followed the code from cause to effect and found nothing
  that prevents it. It says which.
- **Wrong**: it names what prevents the problem, or shows a run where it doesn't happen.
- **Not shown**: neither. Treat it as dropped.

It also says how much a player or contributor would notice, and whether `main` has the problem.

If you can't start other agents, do steps 2 and 3 in separate new sessions, and say in the review if
even that wasn't possible.

## 4. Post

Post one review on the PR, before fixing anything, with each surviving finding as a comment on its line.
Write it to a file outside the repository and send it:

```sh
gh api repos/sskirby/kirby-melee/pulls/<number>/reviews --input /tmp/review.json
```

```json
{
  "commit_id": "<sha>",
  "event": "COMMENT",
  "body": "Adversarial review: 7 findings, 4 survived. Dropped: ...",
  "comments": [
    { "path": "src/ai.ts", "line": 374, "side": "RIGHT", "body": "**The computer pilot steers its ram late.** ..." }
  ]
}
```

- Open each comment with the problem in one bold sentence, then how to make it happen and what it
  does to the player. Say if it's **already on `main`**.
- GitHub only takes comments on lines in the diff. Put a finding about any other line in the review's
  body, with its file and line.
- In the body, say how many findings there were, and give each dropped one a line with the reason.
- If nothing survived, post the body anyway, so the PR shows it was reviewed.

## 5. Fix

For each finding that stands:

1. Write a test that reproduces it, or extend one that nearly does, and **run it to see it fail**.
2. Fix it, and see the test pass.
3. Reply to the comment with the commit and the test's name
   (`gh api repos/sskirby/kirby-melee/pulls/<number>/comments/<comment id>/replies -f body=...`).

- Extending an existing test is fine as long as it still covers what it did before.
- A mistake in prose has nothing to test: fix it and say so in the reply. If a wrong
  command or list could be checked by a test, write the test.
- For a bug that's already on `main`, fix it here if this change makes it worse or the fix is small and
  in the same code. Otherwise leave it, and list it in your report so it isn't lost.
- If you leave a finding unfixed, say why in the reply.

## 6. Finish

Push the fixes and wait for CI. Then run `/verify` last, so its pictures show the code that will be merged.

In the report that says the PR is ready, give one line on the review: how many findings survived,
what was fixed, and anything left for someone to decide.
