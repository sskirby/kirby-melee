# The shared gauntlet leaderboard

One list of the best gauntlet runs, which every player sees. Each run on it was played again from the keys its player
pressed, and came to the points it shows.

| Part | Where |
|---|---|
| The run as it is sent | `src/sent-run.ts`, with its keys from `src/run-keys.ts` |
| The game's side: loading the list, sending a run, and the service's address | `src/leaderboard.ts` |
| The runs that were sent and haven't arrived | `src/unsent-runs.ts` |
| The secrets with which a browser can delete the runs it sent | `src/sent-runs.ts` |
| The service that takes runs and gives out the list, a Cloudflare Worker | `leaderboard/worker.ts` |
| Its database, Cloudflare's D1 | `leaderboard/migrations/` |
| Playing a run again | `src/gauntlet-replay.ts`, started by `tools/replay-run.ts` |
| What GitHub's jobs do with the database and the replays | `tools/leaderboard.ts` |
| Which balance version a release has | `tools/balance.ts` |
| The jobs | `.github/workflows/leaderboard-*.yml` |

## How a run gets on the list

1. The game sends it to the service with a name. The service stores it as `unchecked` if it could be a run, its name
   is fit to show and it wasn't sent before. The game keeps the run in the browser until the service has answered, and
   tries again by itself, on later visits too (`src/unsent-runs.ts`). After three failed tries it shows a button that
   sends every such run again. Sending one twice does no harm, since the database holds a ship and seed only once.
2. If no other run was waiting, it starts the job `leaderboard-check.yml`, which takes the unchecked runs, up to 200
   at a time. Every five minutes the service starts it again if any still wait and no check is under way, but only
   once an hour when one has waited for an hour. Only one check runs at a time, on one machine, however many runs are
   sent. GitHub has a timer for the job too, but that can be hours late. The job plays each run with the code and
   config of the commit it was played on, which has to be on `main` and not have been replaced more than 7 days
   before.
3. If the replay comes to the same points, the run is `shown`. If not, it is `failed`, with the reason in `problem`,
   without its keys, and deleted after 90 days. The keys are in the job's file `runs` for a week.

The replay is all that counts: it says which upgrades were picked and how many fights were won, not the player. The job
that plays runs has no access to the token, since the runs come from strangers.

If a release's game can't be started at all, its runs fail and the job ends red, with the error in the log of `replay`.

A replay can't tell who pressed the keys, or how fast the game ran while they did.

## The balance version

Each run on the list shows the balance version it was flown on. Runs on older versions than the game's are dimmed, and
can be left out. The version is counted from the history of `main`: one more for each commit that changed the recorded
fights (whole gauntlet runs among them), `src/gauntlet.ts`, or a setting of the ships, the game or the gauntlet that is more than looks. So nobody has to
raise it. The site's build and the job that checks runs both count it, which takes a clone with the whole history.

## A new list

Raise `SEASON` in `src/sent-run.ts` when a change to the balance or the points makes new runs unfair to compare with
old ones. Runs played on that release or a later one go on a new list. The old lists stay in the database, and the
service still gives them out (`/runs?season=1`), but the game shows only the newest.

## Taking an entry off

On GitHub, open Actions, then "Remove a leaderboard entry", then Run workflow, and give the name and points as the list
shows them. In the database, that erases the run as a player's own deletion does.

## A player deletes their runs

There are no accounts. The game makes a random secret for each run it sends, keeps it in the browser, and sends it along.
The database has only the secret's SHA-256 hash. **Delete my runs** sends the secrets, and the service erases the runs whose
hashes match: everything but the ship and seed, which stop the same run from being sent again. Runs that are waiting or
failed go too, and those that haven't arrived aren't sent any more.

- The service may still give a deleted run out for up to a minute.
- Cloudflare can bring the database back as it was on any of the last 7 days (30 on the paid plan), deleted runs too. That can't
  be turned off. After doing so, delete those runs again.
- The job that checks runs keeps its files on GitHub for 7 days. They hold keys and seeds, but no names. Its log,
  which GitHub keeps for longer, has each run's number and points.
- Without the secret, because the browser was cleared or the run was sent before there were any, only the owner can take
  a run off.

## Setting it up

It needs a free Cloudflare account, and two settings in the GitHub repository (Settings, Secrets and variables, Actions).
Without them the jobs do nothing.

- The secret `CLOUDFLARE_API_TOKEN`: an account API token that may edit Workers Scripts and D1, and nothing else.
- The variable `CLOUDFLARE_ACCOUNT_ID`.

A third is optional, and without it a run may wait for hours until GitHub's timer starts the check:

- The secret `LEADERBOARD_GITHUB_TOKEN`: a fine-grained GitHub token for this repository alone, with read and write access to
  Actions, and nothing else. The deploy hands it on to the service, and goes red if GitHub refuses it. Run the deploy again
  after changing or deleting it. It runs out on the date it was made with.

Then run the workflow "Deploy the leaderboard". It makes the database, and claims a `workers.dev` address if the account has none. After that, each push to `main`
that changes the service deploys it.

After 60 days without a commit, GitHub disables the check altogether, so the service can't start it either. The Actions
page has a button to enable it again, and the runs that were waiting are then checked.

The free plan allows 100,000 requests a day, and 100,000 rows written and 5 million read. A full list is up to 200 rows, the best 100 of all and
the best 100 on the newest balance version, so
the service gives the same answer out again for a minute. Beyond the limits it answers with errors until midnight UTC,
and nothing is charged.

## Trying it locally

From this folder, after `npm ci`:

```sh
npx wrangler d1 migrations apply kirby-melee-leaderboard --local
npx wrangler dev
```

The unit tests (`test/leaderboard.test.ts`) run the service in Node on a SQLite database.
