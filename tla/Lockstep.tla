------------------------------ MODULE Lockstep ------------------------------
(***************************************************************************)
(* The online lockstep in src/net.ts (class Lockstep), with the host's     *)
(* spectator feed from src/online.ts, as a TLA+ model for the TLC model    *)
(* checker. Run it with `mise run tla`.                                    *)
(*                                                                         *)
(* Three browsers: the host H (player 1, the authority), the guest G       *)
(* (player 2) and one spectator S. They talk over WebRTC data channels,    *)
(* which PeerJS opens reliable and ordered, so each direction is a FIFO    *)
(* queue; messages can sit in it for any length of time, and every         *)
(* browser runs at its own pace (a hidden tab stops running altogether).   *)
(*                                                                         *)
(* The players' keys ('in') go on a channel of their own that never        *)
(* resends and keeps no order. Every frame, each player sends again all    *)
(* the inputs the other has not acknowledged (each message says how far    *)
(* its sender has the other's: `ack`), so an input lost on the way comes   *)
(* in a later copy. The model takes that as given and leaves out the       *)
(* copies and acknowledgements (test/net.test.ts covers those): an input   *)
(* already scheduled reaches the other player at any later moment, in any  *)
(* order, alongside the other messages, which keep their own order          *)
(* (action RecvKey). That holds as long as the sender keeps sending them   *)
(* until acknowledged, also once its own match is over (Game.frame), and   *)
(* each lockstep takes only keys stamped with its own duel's seed: the     *)
(* model plays one duel, so neither is in it.                              *)
(*                                                                         *)
(* What is left out: the world itself. A world is "the host's world at     *)
(* this tick" or "drifted" (`bad`): floating-point maths can round         *)
(* differently on another browser, so the guest's or spectator's copy can  *)
(* silently drift at any moment (action Drift). A world's fingerprint      *)
(* matches the host's exactly when its copy has not drifted, provided both *)
(* played the same inputs, which is checked separately (InputsAgree).      *)
(* Each player's input is abstracted to the bits that steer the protocol:  *)
(* "N" (none), "P" (asks to pause) or "R" (asks to resume).                *)
(*                                                                         *)
(* Both players start with the same input delay, then each retunes its own *)
(* at any moment (it follows the ping in the code): longer at once, the    *)
(* gap filled with the input held last; shorter a tick at a time.          *)
(*                                                                         *)
(* The guest's page may reload, or its connection may be lost, at any     *)
(* moment (action Drop): what is on its way between the players is lost,  *)
(* and so is all the guest knew. Once the host notices (Hold) its match   *)
(* stands still and its lockstep starts afresh from the tick it is at: no *)
(* key or acknowledgement from before counts any more. Back in its seat   *)
(* (Return), the guest gets the host's world and starts from there too,   *)
(* with a pause as the first input both sides take for granted.           *)
(*                                                                         *)
(* Names follow the code: tick, inputs (inp), myHashes (myH), hostHashes   *)
(* (hostH), awaitingSnapshot (awaiting), pendingSnapshot (pending), fed.   *)
(***************************************************************************)
EXTENDS Naturals, Sequences, TLC

CONSTANTS
  Delay,       \* delayTicks at the start: how far ahead local input is scheduled
  MaxDelay,    \* the longest delay a player may retune to (MAX_DELAY_TICKS)
  MaxRetunes,  \* delay changes, in all
  HashEvery,   \* hashEvery: ticks between fingerprint checks
  History,     \* HISTORY_TICKS: input history kept, and the "near tick" window
  FeedAhead,   \* how far ahead of its tick a spectator takes fed inputs (4 * HISTORY_TICKS)
  MaxTick,     \* ticks in the match (the model stops there)
  MaxPresses,  \* pause / resume key presses, and pages going out of sight, in all
  MaxDrift,    \* times a copy may drift, in all
  Spectating,  \* whether a spectator joins
  MaxDrops,    \* times the guest's page is lost and comes back, in all
  Drifters     \* the copies that may drift: a subset of {G, S} (fewer keeps a check quick)

H == 0
G == 1
S == 2
Nodes == {H, G, S}
Copies == {G, S}           \* the browsers that check against the host
None == "none"
TickRange == 0 .. (MaxTick + MaxDelay)
Chans == {"HG", "GH", "HS", "SH"}
ToHost(n) == IF n = G THEN "GH" ELSE "SH"
FromHost(n) == IF n = G THEN "HG" ELSE "HS"
Other(p) == 1 - p

VARIABLES
  node,      \* each browser's Lockstep (a record, see InitNode)
  chan,      \* the four one-way message queues
  specReady, \* host: the spectator has asked to watch (Spectator.ready)
  joined,    \* spectator: has sent 'watch'
  sent,      \* per player: one past the last tick whose input it has sent (scheduledTo)
  delay,     \* per player: its delayTicks now
  retunes,   \* delay changes so far
  feedHigh,  \* host: one past the last tick fed to the spectator
  presses,   \* pause / resume presses so far
  drifts,    \* drifts so far
  link,      \* between the players: "up", "down" (the guest is gone, unnoticed) or "held" (the host waits for it)
  drops      \* times the guest was lost so far

linkVars == <<link, drops>>
vars == <<node, chan, specReady, joined, sent, delay, retunes, feedHigh, presses, drifts, linkVars>>

Empty == [t \in TickRange |-> None]
NoSnap == [on |-> FALSE, n |-> 0, p |-> FALSE]
FirstTicks == [t \in TickRange |-> IF t < Delay THEN "N" ELSE None]

InitNode(n) ==
  [ tick     |-> 0,
    paused   |-> FALSE,
    inp      |-> [q \in {0, 1} |-> IF n = S THEN Empty ELSE FirstTicks],
    req      |-> "N",          \* request: what this player asks for with its next input
    bad      |-> FALSE,        \* this copy has drifted from the host's world
    myH      |-> Empty,        \* tick -> "ok" / "bad": own fingerprint, not yet compared
    hostH    |-> {},           \* ticks with a host fingerprint, not yet compared
    awaiting |-> FALSE,
    pending  |-> NoSnap,       \* [on, n, p]: a snapshot that arrived for a tick still ahead
    started  |-> n # S,        \* spectator, or a guest who was lost: has a match (startAt)
    fed      |-> 0,
    played   |-> [t \in TickRange |-> <<>>], \* tick -> <<input 1, input 2, paused after>>, for checking
    broken   |-> FALSE ]       \* a resync replay found an input missing

Init ==
  /\ node = [n \in Nodes |-> InitNode(n)]
  /\ chan = [c \in Chans |-> <<>>]
  /\ specReady = FALSE
  /\ joined = FALSE
  /\ sent = [p \in {H, G} |-> Delay]
  /\ delay = [p \in {H, G} |-> Delay]
  /\ retunes = 0
  /\ feedHigh = 0
  /\ presses = 0
  /\ drifts = 0
  /\ link = "up"
  /\ drops = 0

(* Append a sequence of <<queue, message>> pairs to the queues. *)
Send(c, out) ==
  LET f[i \in 0 .. Len(out)] ==
        IF i = 0 THEN c ELSE [f[i - 1] EXCEPT ![out[i][1]] = Append(@, out[i][2])]
  IN f[Len(out)]

(* nearTick: within the kept input history either way. *)
Near(s, t) == t >= s.tick - History + 1 /\ t <= s.tick + History

(* The part of stepOnce every step shares, replays included. *)
BasicStep(s) ==
  LET t   == s.tick
      i0  == s.inp[0][t]
      i1  == s.inp[1][t]
      ask == IF s.paused THEN "R" ELSE "P"
      p2  == IF i0 = ask \/ i1 = ask THEN ~s.paused ELSE s.paused
      old == t + 1 - History
      inp2 == IF old >= 0 THEN [q \in {0, 1} |-> [s.inp[q] EXCEPT ![old] = None]] ELSE s.inp
  IN [s EXCEPT !.paused = p2, !.tick = t + 1, !.inp = inp2,
                !.played[t] = <<i0, i1, p2>>,
                !.broken = @ \/ i0 = None \/ i1 = None]

RECURSIVE Replay(_, _)
Replay(s, now) == IF s.tick >= now THEN s ELSE Replay(BasicStep(s), now)

(* applySnapshot: take the host's world at tick n, then replay our own later ticks on top. *)
Apply(s, n, p) ==
  Replay([s EXCEPT !.pending = NoSnap, !.awaiting = FALSE, !.myH = Empty, !.hostH = {},
                   !.bad = FALSE, !.tick = n, !.paused = p], s.tick)

(* compareHashes; returns the new state and the messages to send. *)
Compare(s, t, n) ==
  IF s.myH[t] # None /\ t \in s.hostH THEN
    LET same == s.myH[t] = "ok"
        s1 == [s EXCEPT !.myH = [k \in TickRange |-> IF k <= t THEN None ELSE s.myH[k]],
                        !.hostH = {k \in s.hostH : k > t}]
    IN IF ~same /\ ~s.awaiting
         THEN [s |-> [s1 EXCEPT !.awaiting = TRUE], out |-> << <<ToHost(n), [type |-> "resync"]>> >>]
         ELSE [s |-> s1, out |-> <<>>]
  ELSE [s |-> s, out |-> <<>>]

(* stepOnce, not replaying: returns the new state and the messages to send. *)
FullStep(s, n) ==
  LET t  == s.tick
      s1 == BasicStep(s)
      s2 == IF s1.pending.on /\ s1.pending.n = s1.tick
              THEN Apply(s1, s1.pending.n, s1.pending.p) ELSE s1
      nt == s2.tick
      hashTick == nt % HashEvery = 0
      feed == IF n = H /\ specReady
                THEN << <<"HS", [type |-> "feed", t |-> t, b |-> <<s.inp[0][t], s.inp[1][t]>>]>> >>
                ELSE <<>>
  IN IF n = H THEN
       [s |-> s2,
        out |-> feed \o (IF hashTick
                           THEN << <<"HG", [type |-> "hash", t |-> nt]>> >>
                                \o (IF specReady THEN << <<"HS", [type |-> "hash", t |-> nt]>> >> ELSE <<>>)
                           ELSE <<>>)]
     ELSE IF hashTick
       THEN Compare([s2 EXCEPT !.myH[nt] = IF s2.bad THEN "bad" ELSE "ok"], nt, n)
       ELSE [s |-> s2, out |-> <<>>]

-----------------------------------------------------------------------------
(* Actions *)

(* A player presses pause (or resume): Game.togglePause. *)
Press(p) ==
  /\ presses < MaxPresses
  /\ node[p].started /\ link # "held"
  /\ node[p].tick < MaxTick
  /\ node' = [node EXCEPT ![p].req = IF node[p].paused THEN "R" ELSE "P"]
  /\ presses' = presses + 1
  /\ UNCHANGED <<chan, specReady, joined, sent, delay, retunes, feedHigh, drifts>>

(* A player's page goes out of sight: Lockstep.pauseNow. It asks for a pause with this tick's input at once, as
   it plays no more until it is back. With that input scheduled already, the request waits for the next one. *)
LookAway(p) ==
  LET s   == node[p]
      t   == s.tick + delay[p]
      from == sent[p]
  IN /\ presses < MaxPresses
     /\ s.started
     /\ s.tick < MaxTick
     /\ IF from <= t
          THEN /\ node' = [node EXCEPT ![p].req = "N",
                                      ![p].inp[p] = [k \in TickRange |-> IF k = t THEN "P"
                                                                        ELSE IF from <= k /\ k < t THEN "N"
                                                                        ELSE s.inp[p][k]]]
               /\ sent' = [sent EXCEPT ![p] = t + 1]
          ELSE /\ node' = [node EXCEPT ![p].req = "P"]
               /\ UNCHANGED sent
     /\ presses' = presses + 1
     /\ UNCHANGED <<chan, specReady, joined, delay, retunes, feedHigh, drifts>>

(* Lockstep.advance for a player: schedule this frame's input, then play a tick if the other's input is in.
   After the delay grew, the ticks between the last one scheduled and this one get the input held last,
   without its pause or resume request ("N"); after it shrank, this tick is already scheduled. *)
Advance(p) ==
  LET s   == node[p]
      t   == s.tick + delay[p]
      from == sent[p]
      new == from <= t
      s1  == IF new THEN [s EXCEPT !.inp[p] = [k \in TickRange |-> IF k = t THEN s.req
                                                                 ELSE IF from <= k /\ k < t THEN "N"
                                                                 ELSE s.inp[p][k]],
                                   !.req = "N"]
             ELSE s
      can == s1.inp[Other(p)][s.tick] # None
      r   == IF can THEN FullStep(s1, p) ELSE [s |-> s1, out |-> <<>>]
  IN /\ s.tick < MaxTick
     /\ s.started /\ link # "held"
     /\ new \/ can
     /\ node' = [node EXCEPT ![p] = r.s]
     /\ chan' = Send(chan, r.out)
     /\ sent' = IF new THEN [sent EXCEPT ![p] = t + 1] ELSE sent
     /\ feedHigh' = IF can /\ p = H /\ specReady THEN s.tick + 1 ELSE feedHigh
     /\ UNCHANGED <<specReady, joined, delay, retunes, presses, drifts>>

(* Lockstep.retune, to a longer delay: at once. *)
Lengthen(p) ==
  /\ retunes < MaxRetunes
  /\ node[p].started /\ link # "held"
  /\ node[p].tick < MaxTick
  /\ \E d \in (delay[p] + 1) .. MaxDelay : delay' = [delay EXCEPT ![p] = d]
  /\ retunes' = retunes + 1
  /\ UNCHANGED <<node, chan, specReady, joined, sent, feedHigh, presses, drifts>>

(* Lockstep.retune, to a shorter delay: a tick at a time, and not while the last one's skip is still to come.
   (The code also waits for an advance that sent keys after a skip; that only keeps keys fresh, so the
   model allows more than the code does.) *)
Shorten(p) ==
  /\ retunes < MaxRetunes
  /\ node[p].started /\ link # "held"
  /\ node[p].tick < MaxTick
  /\ delay[p] > 1
  /\ sent[p] <= node[p].tick + delay[p]
  /\ delay' = [delay EXCEPT ![p] = @ - 1]
  /\ retunes' = retunes + 1
  /\ UNCHANGED <<node, chan, specReady, joined, sent, feedHigh, presses, drifts>>

(* Lockstep.advance for the spectator: play a tick once the host has fed both inputs for it. *)
Watch ==
  LET s == node[S]
      r == FullStep(s, S)
  IN /\ s.started /\ s.tick < MaxTick
     /\ s.inp[0][s.tick] # None /\ s.inp[1][s.tick] # None
     /\ node' = [node EXCEPT ![S] = r.s]
     /\ chan' = Send(chan, r.out)
     /\ UNCHANGED <<specReady, joined, sent, delay, retunes, feedHigh, presses, drifts>>

(* Someone opens the invite link after the guest: they ask to watch. *)
Join ==
  /\ Spectating
  /\ ~joined
  /\ joined' = TRUE
  /\ chan' = [chan EXCEPT !["SH"] = Append(@, [type |-> "watch"])]
  /\ UNCHANGED <<node, specReady, sent, delay, retunes, feedHigh, presses, drifts>>

(* A guest's or spectator's world drifts from the host's (different rounding). *)
Drift(n) ==
  /\ n \in Drifters
  /\ drifts < MaxDrift
  /\ node[n].started /\ ~node[n].bad
  /\ node' = [node EXCEPT ![n].bad = TRUE]
  /\ drifts' = drifts + 1
  /\ UNCHANGED <<chan, specReady, joined, sent, delay, retunes, feedHigh, presses>>

(* Taking the next message off a queue: c is the queue, m the message. *)
Deliver(c, m, s2, out, sr) ==
  /\ node' = [node EXCEPT ![IF c \in {"HG"} THEN G ELSE IF c = "HS" THEN S ELSE H] = s2]
  /\ chan' = Send([chan EXCEPT ![c] = Tail(@)], out)
  /\ specReady' = sr
  /\ UNCHANGED <<joined, sent, delay, retunes, feedHigh, presses, drifts>>

(* Lockstep.receive 'in': player p's input for tick t reaches the other player, if it is for a tick near
   theirs (one further on comes again in a later copy; one already played is no longer needed). *)
RecvKey(p, t) ==
  LET me == Other(p)
      s  == node[me]
  IN /\ link = "up" /\ node[G].started   \* (a guest still without the match drops them; they come again)
     /\ t < sent[p]
     /\ s.inp[p][t] = None
     /\ t >= s.tick
     /\ t + 1 <= s.tick + 2 * MaxDelay + History
     /\ node' = [node EXCEPT ![me].inp[p][t] = node[p].inp[p][t]]
     /\ UNCHANGED <<chan, specReady, joined, sent, delay, retunes, feedHigh, presses, drifts>>

(* 'hash' at a guest or spectator. *)
RecvHash(c, n, m) ==
  LET s == node[n]
      r == Compare([s EXCEPT !.hostH = @ \cup {m.t}], m.t, n)
  IN IF Near(s, m.t) THEN Deliver(c, m, r.s, r.out, specReady)
                     ELSE Deliver(c, m, s, <<>>, specReady)

(* 'snap' at a guest or spectator: only the one it asked for. A guest waits for a snapshot from a
   tick still ahead; a spectator schedules no input of its own, so it jumps straight there, however
   far behind it has fallen. *)
RecvSnap(c, n, m) ==
  LET s == node[n]
      asked == s.awaiting /\ ~s.pending.on
      \* Older than the input history (the keys, on a channel of their own, ran on ahead of it): ask again.
      old == m.n < s.tick - History + 1
      take == asked /\ ~old /\ (n = S \/ m.n <= s.tick + History)
      s2 == IF ~take THEN s
            ELSE IF m.n <= s.tick \/ n = S THEN [Apply(s, m.n, m.p) EXCEPT !.fed = IF m.n > @ THEN m.n ELSE @]
            ELSE [s EXCEPT !.pending = [on |-> TRUE, n |-> m.n, p |-> m.p]]
  IN Deliver(c, m, s2, IF asked /\ old THEN << <<ToHost(n), [type |-> "resync"]>> >> ELSE <<>>, specReady)

(* 'feed' at the spectator: both players' inputs for a tick. One too far ahead to keep means this
   spectator has fallen far behind (its tab was hidden, say): it asks for the host's world instead. *)
RecvFeed(m) ==
  LET s == node[S]
      old == m.t < s.tick - History
      far == m.t + 1 > s.tick + FeedAhead
      s2 == [s EXCEPT !.inp = [q \in {0, 1} |-> [s.inp[q] EXCEPT ![m.t] = m.b[q + 1]]],
                      !.fed = IF m.t + 1 > s.fed THEN m.t + 1 ELSE s.fed]
  IN IF far /\ ~s.awaiting
       THEN Deliver("HS", m, [s EXCEPT !.awaiting = TRUE], << <<"SH", [type |-> "resync"]>> >>, specReady)
     ELSE Deliver("HS", m, IF old \/ far THEN s ELSE s2, <<>>, specReady)

(* 'match' at the spectator (OnlineSession.watchMatch, then startAt). *)
RecvMatch(m) ==
  Deliver("HS", m,
          [node[S] EXCEPT !.tick = m.n, !.fed = m.n, !.paused = m.p, !.started = TRUE,
                          !.bad = FALSE, !.inp = [q \in {0, 1} |-> Empty],
                          !.myH = Empty, !.hostH = {}, !.awaiting = FALSE, !.pending = NoSnap],
          <<>>, specReady)

(* The guest's page or its connection is gone. What it had played is forgotten with it: the host's
   match is the one that goes on. *)
Drop ==
  /\ link = "up" /\ drops < MaxDrops /\ node[H].tick < MaxTick
  /\ link' = "down" /\ drops' = drops + 1
  /\ node' = [node EXCEPT ![G] = [InitNode(G) EXCEPT !.started = FALSE, !.inp = [q \in {0, 1} |-> Empty]]]
  /\ chan' = [chan EXCEPT !["HG"] = <<>>, !["GH"] = <<>>]
  /\ UNCHANGED <<specReady, joined, sent, delay, retunes, feedHigh, presses, drifts>>

(* The inputs both players take for granted from tick n on, with an input delay of d: a pause as it starts. *)
Restart(n, d) ==
  [q \in {0, 1} |-> [t \in TickRange |-> IF t < n \/ t >= n + d THEN None ELSE IF q = G /\ t = n THEN "P" ELSE "N"]]

(* The host notices (OnlineSession.hold): its lockstep starts afresh from where it stands (Lockstep.startAt). *)
Hold ==
  /\ link = "down" /\ node[H].tick < MaxTick
  /\ link' = "held"
  /\ node' = [node EXCEPT ![H].inp = Restart(node[H].tick, delay[H]), ![H].req = "N"]
  /\ sent' = [sent EXCEPT ![H] = node[H].tick + delay[H]]
  /\ UNCHANGED <<chan, specReady, joined, delay, retunes, feedHigh, presses, drifts, drops>>

(* The guest is back in its seat, and gets the match as it stands (OnlineSession.sendGame). *)
Return ==
  /\ link = "held" /\ link' = "up"
  /\ chan' = [chan EXCEPT !["HG"] = <<[type |-> "match", n |-> node[H].tick, p |-> node[H].paused, d |-> delay[H]]>>,
                          !["GH"] = <<>>]
  /\ delay' = [delay EXCEPT ![G] = delay[H]]
  /\ sent' = [sent EXCEPT ![G] = node[H].tick + delay[H]]
  /\ UNCHANGED <<node, specReady, joined, retunes, feedHigh, presses, drifts, drops>>

(* 'match' at the returning guest (OnlineSession.watchMatch, then Lockstep.startAt). *)
RecvBack(m) ==
  Deliver("HG", m, [InitNode(G) EXCEPT !.tick = m.n, !.paused = m.p, !.inp = Restart(m.n, m.d)], <<>>, specReady)

Receive(c) ==
  /\ chan[c] # <<>>
  /\ c \in {"HG", "GH"} => link = "up"   \* (what the host still says to a guest who is gone goes nowhere)
  /\ LET m == Head(chan[c]) IN
       CASE c \in {"HG", "HS"} /\ m.type = "hash" -> RecvHash(c, IF c = "HG" THEN G ELSE S, m)
         [] c \in {"HG", "HS"} /\ m.type = "snap" -> RecvSnap(c, IF c = "HG" THEN G ELSE S, m)
         [] c = "GH" /\ m.type = "resync" ->
              Deliver(c, m, node[H], << <<"HG", [type |-> "snap", n |-> node[H].tick, p |-> node[H].paused]>> >>, specReady)
         \* OnlineSession.fromSpectator: 'resync' gets the world as it is now; 'watch' gets the running match.
         [] c = "SH" /\ m.type = "resync" ->
              Deliver(c, m, node[H], << <<"HS", [type |-> "snap", n |-> node[H].tick, p |-> node[H].paused]>> >>, specReady)
         [] c = "SH" /\ m.type = "watch" ->
              /\ Deliver(c, m, node[H], << <<"HS", [type |-> "match", n |-> node[H].tick, p |-> node[H].paused]>> >>, TRUE)
         [] c = "HS" /\ m.type = "feed"   -> RecvFeed(m)
         [] c = "HS" /\ m.type = "match"  -> RecvMatch(m)
         [] c = "HG" /\ m.type = "match"  -> RecvBack(m)

(* Everyone has played the whole match and every queue is empty. *)
Done ==
  /\ node[H].tick = MaxTick
  \* (A guest lost so late that the host, with the keys it had, still played to the end has no match to come back to.)
  /\ node[G].tick = MaxTick \/ link = "down"
  /\ \A c \in Chans : chan[c] = <<>> \/ (link = "down" /\ c = "HG")
  /\ ~joined \/ node[S].tick = MaxTick

Next ==
  \/ /\ \/ \E p \in {H, G} : Press(p) \/ LookAway(p) \/ Advance(p) \/ Lengthen(p) \/ Shorten(p)
        \/ \E p \in {H, G}, t \in TickRange : RecvKey(p, t)
        \/ Watch \/ Join
        \/ \E n \in Copies : Drift(n)
        \/ \E c \in Chans : Receive(c)
     /\ UNCHANGED linkVars
  \/ Drop \/ Hold \/ Return
  \/ Done /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* What must always hold *)

(* Every browser plays the same two inputs at every tick, and is paused (or not) after it alike. *)
InputsAgree ==
  \A a, b \in Nodes, t \in TickRange :
    node[a].played[t] # <<>> /\ node[b].played[t] # <<>> => node[a].played[t] = node[b].played[t]

(* Both players are in the match, and neither has just been lost. *)
Together == link = "up" /\ node[G].started

(* Neither player gets ahead of the other by more than the other's input delay (plus the tick being played). *)
LeadBound == Together =>
  /\ node[H].tick <= node[G].tick + delay[G] + 1
  /\ node[G].tick <= node[H].tick + delay[H] + 1

(* A player never schedules input further ahead than its delay (plus the tick being played). *)
ScheduledWithinDelay == \A p \in {H, G} : node[p].started => sent[p] <= node[p].tick + delay[p] + 1

(* A resync's replay always finds the inputs it needs. *)
ReplayComplete == \A n \in Nodes : ~node[n].broken

(* A snapshot waiting for its tick is never passed by. *)
PendingAhead == \A n \in Copies : node[n].pending.on => node[n].pending.n >= node[n].tick

InFlight(c, type) == \E i \in 1 .. Len(chan[c]) : chan[c][i].type = type

(* Once a copy asks for a resync, the host's world is on its way: the request or the answer is in
   flight, or the answer is waiting for its tick. Otherwise awaitingSnapshot stays set and that copy
   never asks again, however far it drifts. *)
ResyncAnswered ==
  \A n \in Copies :
    node[n].awaiting => node[n].pending.on \/ InFlight(ToHost(n), "resync") \/ InFlight(FromHost(n), "snap")

HasInput(n, q, t) == node[n].inp[q][t] # None

(* Every input a player still has to play is either here or still kept by the other player, who sends
   it again every frame until it is acknowledged. Otherwise it waits forever. (A spectator that waits
   forever shows up as a deadlock: it never reaches Done.) *)
NoLostInputs == Together =>
  /\ \A t \in node[G].tick .. (sent[H] - 1) : HasInput(G, 0, t) \/ HasInput(H, 0, t)
  /\ \A t \in node[H].tick .. (sent[G] - 1) : HasInput(H, 1, t) \/ HasInput(G, 1, t)

TypeOK ==
  /\ \A n \in Nodes : node[n].tick \in 0 .. MaxTick
  /\ \A p \in {H, G} : delay[p] \in 1 .. MaxDelay
  /\ link \in {"up", "down", "held"}
  /\ presses \in 0 .. MaxPresses /\ drifts \in 0 .. MaxDrift
=============================================================================
