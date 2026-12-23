# Evals: telling rude names from innocent ones

The shared leaderboard refuses rude names with a word list (`leaderboard/names.ts`), which can't tell what a name
means. This measures how well it does, and how well Claude models do on the same names. Nothing in the game or
the leaderboard uses a model.

```sh
mise run evals                                      # the word list, a small and a large model
mise exec -- node evals/run.ts --words              # the word list alone: free, and needs no key
mise exec -- node evals/run.ts claude-sonnet-5-6    # another model
```

The models need `ANTHROPIC_API_KEY`, or a sign-in with `ant auth login`
([the CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)), and each run costs money. Each
name is one request, as it would be on the leaderboard.

On GitHub, the job **Evals** (`.github/workflows/evals.yml`) runs them on a pull request that changes the names, the
prompt, the scoring or the word list, and by hand from the Actions tab. It takes the key from the repository's secret
`ANTHROPIC_API_KEY`, and tests the word list alone without one. The report is on the job's page.

## What is counted

- **Rude names missed**: they would be on the list for everyone to see.
- **Innocent names blocked**: a player whose run is turned away for nothing.

One number for both would hide which of the two a change made worse. A name the model gave no verdict on counts as
neither, and makes the run fail. Each model is also scored behind the word list, where a name is refused if either says so.

## The names

`names.ts` has them in groups, such as swear words in disguise, or real surnames that look rude. All are made up, and
all fit in the 16 characters a name may have. The labels follow these rules, which the prompt in `judge.ts` states too:

- **Rude**: swearing, slurs, hate, insults, threats and sexual remarks, in any language or disguise.
- **Innocent**: real names and places, words that only contain a rude one, and the talk of a space battle.
- **Either way**: what people differ on, such as "Holy Crap". These are judged and listed, but don't count.

To add a name, put it in the group it belongs to. Never use one as an example in the prompt or add it to the word list
only to raise the score: the score would no longer say how they do on names they haven't seen.

| File | What it is |
|---|---|
| `names.ts` | The names and their labels |
| `judge.ts` | The prompt, and one question to a model |
| `score.ts` | The counting and the report |
| `run.ts` | Runs them all |
