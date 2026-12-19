# A model of online play

`Lockstep.tla` is a [TLA+](https://lamport.azurewebsites.net/tla/tla.html)
model of the online lockstep: `Lockstep` in `src/net.ts`, and the host's
spectator feed in `src/online.ts`. `mise run tla` hands it to TLC, the TLA+
model checker, which tries every order in which things can happen in a small
match and checks that nothing goes wrong in any of them. Unit tests try one
order each; this tries all of them.

The model has three browsers (host, guest, one spectator) and covers:

- messages that take any time to arrive (each direction keeps its order, as
  PeerJS's reliable data channels do),
- browsers running at their own pace, including a hidden tab that stops
  playing but keeps receiving,
- either player pausing or resuming at any moment,
- a guest's or spectator's world drifting from the host's (floating-point
  maths can round differently in another browser), the fingerprint check that
  notices, and the resync that copies the host's world over,
- a spectator joining mid-match.

It leaves out the game itself: a world is either the host's or "drifted". And
it leaves out the session around matches (picking ships, starting, team-battle
duels, leaving).

## What must hold

| Property | Meaning |
| --- | --- |
| `InputsAgree` | Every browser plays the same two inputs at every tick, and is paused or not after it alike |
| `LeadBound` | The players are never more than the input delay (plus one tick) apart |
| `ReplayComplete` | A resync's replay always finds the inputs it needs |
| `PendingAhead` | A snapshot waiting for its tick is never passed by |
| `ResyncAnswered` | Once a copy asks for the host's world, it is on its way; a copy never waits for one that will not come |
| `NoLostInputs` | Every input a player still has to play is here or on its way |
| no deadlock | Everyone reaches the end of the match (a stuck spectator shows up here) |

## Models

Each `.cfg` is one model to check: its sizes and the properties above.

- `Players.cfg`: the two players, with pauses and a guest that drifts.
- `Spectator.cfg`: a spectator who joins at any moment, falls behind and drifts.

The sizes are small (a few ticks, a two-tick input delay) so a check takes
seconds; the bugs it finds come from orderings, which small models already
have. When you change how the lockstep messages are sent, received or acted
on, change the model to match.

## What it found

The first run found two ways a spectator could get stuck, both after its tab
was hidden for a while (fixed, with unit tests in `test/net.test.ts`):

1. Hidden for more than 40 seconds, the host's inputs ran more than
   `4 x HISTORY_TICKS` ahead of it and were dropped, so it froze at that gap for
   the rest of the match. It now asks for the host's world and jumps to it.
2. Hidden for more than 10 seconds, a spectator whose world had drifted
   asked for a resync while catching up, then refused the answer (a snapshot
   more than `HISTORY_TICKS` ahead of it) and never asked again, so it showed
   the wrong fight for the rest of the match. A spectator now takes a
   snapshot however far ahead it is.

It also showed that the snapshot window only works while the input delay stays
below `HISTORY_TICKS - 1`; the host now keeps it within `MAX_DELAY_TICKS`, the
limit the guest already enforced.
