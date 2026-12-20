------------------------------- MODULE Match -------------------------------
(***************************************************************************)
(* How an online match ends, and how the next one starts: the session      *)
(* around the lockstep, in src/online.ts. Run it with `mise run tla`.      *)
(*                                                                         *)
(* Host H and guest G talk over two FIFO queues. Each browser runs its own *)
(* copy of each duel; the lockstep itself (tla/Lockstep.tla) is abstracted *)
(* to what matters here: a copy's world ends with the winner fixed for     *)
(* that duel (`fate`), unless the guest's copy has drifted, in which case  *)
(* it may end with any result, or not at all. A copy can only play on      *)
(* while the other side still sends inputs: once one side stops, the       *)
(* other reaches its world's end only if it falls within the inputs it     *)
(* already has (`grace`), which identical worlds always do.                *)
(*                                                                         *)
(* Covered: picking and readying (toggles in the menu, Rematch), starting  *)
(* a match, drift and resync, how a duel or match ends (the host's word),  *)
(* team battles' duel results and the Next handshake between duels.        *)
(* Left out: spectators, leaving, pausing, config tweaks.                  *)
(***************************************************************************)
EXTENDS Naturals, Sequences, TLC

CONSTANTS
  Team,        \* a team battle (TRUE) or a duel
  Duels,       \* duels in a team battle
  MaxMatches,  \* matches in the model (the first, then rematches)
  MaxToggles,  \* ready toggles in the picker, in all
  MaxDrift     \* times the guest's world may drift, in all

H == 0
G == 1
Ps == {H, G}
Other(p) == 1 - p
Winners == {"p1", "p2", "both"}
None == "none"
Rounds == (1 .. MaxMatches) \X (0 .. (IF Team THEN Duels - 1 ELSE 0))
Out(p) == IF p = H THEN "HG" ELSE "GH"
In(p) == IF p = H THEN "GH" ELSE "HG"

VARIABLES st, m, k, ready, seen, nextMe, nextThem, wover, drift, drifts,
          fate, result, grace, toggles, chan, stale

vars == <<st, m, k, ready, seen, nextMe, nextThem, wover, drift, drifts,
          fate, result, grace, toggles, chan, stale>>

Init ==
  /\ st = [p \in Ps |-> "menu"]
  /\ m = [p \in Ps |-> 0]
  /\ k = [p \in Ps |-> 0]
  /\ ready = [p \in Ps |-> FALSE]
  /\ seen = [p \in Ps |-> [r |-> FALSE, round |-> 0]]
  /\ nextMe = [p \in Ps |-> FALSE]
  /\ nextThem = [p \in Ps |-> FALSE]
  /\ wover = [p \in Ps |-> FALSE]
  /\ drift = FALSE
  /\ drifts = 0
  /\ fate \in [Rounds -> Winners]
  /\ result = [p \in Ps |-> [r \in Rounds |-> None]]
  /\ grace = [p \in Ps |-> FALSE]
  /\ toggles = 0
  /\ chan = [c \in {"HG", "GH"} |-> <<>>]
  /\ stale = FALSE

Running(p) == st[p] = "playing"
SameDuel == m[H] = m[G] /\ k[H] = k[G]
LastDuel(p) == ~Team \/ k[p] = Duels - 1
Round(p) == <<m[p], k[p]>>
Push(c, p, msg) == [c EXCEPT ![Out(p)] = Append(@, msg)]

(* Host, OnlineSession.maybeStart: with both players ready, start the next match on both screens.
   `c` is the queues as they stand; `sn` is the guest's pick as the host last took it. *)
HostMaybe(rdy, sn, c) ==
  IF rdy /\ sn.r /\ m[H] < MaxMatches
  THEN /\ st' = [st EXCEPT ![H] = "playing"]
       /\ m' = [m EXCEPT ![H] = @ + 1]
       /\ k' = [k EXCEPT ![H] = 0]
       /\ ready' = [ready EXCEPT ![H] = FALSE]
       /\ seen' = [seen EXCEPT ![H] = [r |-> FALSE, round |-> sn.round]]
       /\ wover' = [wover EXCEPT ![H] = FALSE]
       /\ nextMe' = [nextMe EXCEPT ![H] = FALSE]
       /\ nextThem' = [nextThem EXCEPT ![H] = FALSE]
       /\ grace' = [grace EXCEPT ![H] = FALSE]
       /\ stale' = (stale \/ sn.round # m[H])
       /\ chan' = Push(c, H, [type |-> "start", m |-> m[H] + 1])
  ELSE /\ ready' = [ready EXCEPT ![H] = rdy]
       /\ seen' = [seen EXCEPT ![H] = sn]
       /\ chan' = c
       /\ UNCHANGED <<st, m, k, wover, nextMe, nextThem, grace, stale>>

(* A player says ready or not: a toggle in the menu, or Rematch on the result screen (setReady). *)
SetReady(p, r) ==
  LET c == Push(chan, p, [type |-> "pick", ready |-> r, round |-> m[p]]) IN
  IF p = H THEN HostMaybe(r, seen[H], c) /\ UNCHANGED <<drift>>
  ELSE /\ ready' = [ready EXCEPT ![G] = r]
       /\ chan' = c
       /\ UNCHANGED <<st, m, k, seen, nextMe, nextThem, wover, grace, stale, drift>>

Toggle(p) ==
  /\ st[p] = "menu" /\ toggles < MaxToggles
  /\ toggles' = toggles + 1
  /\ SetReady(p, ~ready[p])
  /\ UNCHANGED <<drifts, fate, result>>

Rematch(p) ==
  /\ st[p] = "over" /\ ~ready[p] /\ m[p] < MaxMatches
  /\ SetReady(p, TRUE)
  /\ UNCHANGED <<toggles, drifts, fate, result>>

(* The guest's world drifts from the host's; a resync fixes it, but only while the host still steps. *)
Drift ==
  /\ Running(G) /\ ~drift /\ drifts < MaxDrift /\ ~wover[G]
  /\ drift' = TRUE /\ drifts' = drifts + 1
  /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, fate, result, grace, toggles, chan, stale>>

Resync ==
  /\ drift /\ Running(G) /\ Running(H) /\ SameDuel /\ ~wover[G]
  /\ drift' = FALSE
  /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, drifts, fate, result, grace, toggles, chan, stale>>

(* p stops stepping this duel. In lockstep the other side gets only as far as the inputs p already
   sent: with identical worlds that is exactly where its world ends too; a drifted guest's world
   may or may not end in time. *)
Stopping(p) ==
  grace' \in { [grace EXCEPT ![Other(p)] = b] : b \in IF drift THEN BOOLEAN ELSE {TRUE} }

(* p's own world reaches its end: while the other still steps the same duel, or within what it has. *)
WorldEnd(p) ==
  /\ Running(p) /\ ~wover[p]
  /\ (Running(Other(p)) /\ SameDuel) \/ grace[p]
  /\ \E w \in (IF p = G /\ drift THEN Winners ELSE {fate[Round(p)]}) :
       IF p = G THEN
         \* The guest waits for the host's word (and keeps stepping meanwhile).
         /\ wover' = [wover EXCEPT ![G] = TRUE]
         /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, drift, drifts, fate, result, grace, toggles, chan, stale>>
       ELSE
         /\ result' = [result EXCEPT ![p][Round(p)] = w]
         /\ st' = [st EXCEPT ![p] = IF LastDuel(p) THEN "over" ELSE "between"]
         /\ wover' = [wover EXCEPT ![p] = TRUE]
         /\ nextMe' = [nextMe EXCEPT ![p] = FALSE]
         /\ chan' = IF p = H /\ Team THEN Push(chan, H, [type |-> "duel", m |-> m[H], k |-> k[H], w |-> w])
                    ELSE IF p = H THEN Push(chan, H, [type |-> "over", m |-> m[H], w |-> w])
                    ELSE chan
         /\ Stopping(p)
         /\ UNCHANGED <<m, k, ready, seen, nextThem, drift, drifts, fate, toggles, stale>>

BeginDuel(p) ==
  /\ st' = [st EXCEPT ![p] = "playing"]
  /\ k' = [k EXCEPT ![p] = @ + 1]
  /\ nextMe' = [nextMe EXCEPT ![p] = FALSE]
  /\ nextThem' = [nextThem EXCEPT ![p] = FALSE]
  /\ wover' = [wover EXCEPT ![p] = FALSE]
  /\ grace' = [grace EXCEPT ![p] = FALSE]
  /\ drift' = FALSE

(* Between duels: Next, or the intermission running out (sendNextReady, maybeNextDuel). *)
NextReady(p) ==
  /\ st[p] = "between" /\ ~nextMe[p]
  /\ chan' = Push(chan, p, [type |-> "next", k |-> k[p]])
  /\ IF nextThem[p] THEN BeginDuel(p)
     ELSE /\ nextMe' = [nextMe EXCEPT ![p] = TRUE]
          /\ UNCHANGED <<st, k, nextThem, wover, grace, drift>>
  /\ UNCHANGED <<m, ready, seen, drifts, fate, result, toggles, stale>>

Receive(p) ==
  /\ chan[In(p)] # <<>>
  /\ LET msg == Head(chan[In(p)])
         c1 == [chan EXCEPT ![In(p)] = Tail(@)]
     IN CASE msg.type = "pick" /\ p = H ->
               /\ IF msg.round # m[H]
                  THEN chan' = c1 /\ UNCHANGED <<st, m, k, ready, seen, wover, nextMe, nextThem, grace, stale>>
                  ELSE HostMaybe(ready[H], [r |-> msg.ready, round |-> msg.round], c1)
               /\ UNCHANGED <<drift, drifts, fate, result, toggles>>
          [] msg.type = "pick" /\ p = G ->
               /\ chan' = c1
               /\ seen' = [seen EXCEPT ![G] = [r |-> msg.ready, round |-> msg.round]]
               /\ UNCHANGED <<st, m, k, ready, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale>>
          [] msg.type = "start" ->   \* guest: beginMatch, whatever it was doing
               /\ chan' = c1
               /\ st' = [st EXCEPT ![G] = "playing"]
               /\ m' = [m EXCEPT ![G] = msg.m]
               /\ k' = [k EXCEPT ![G] = 0]
               /\ ready' = [ready EXCEPT ![G] = FALSE]
               /\ wover' = [wover EXCEPT ![G] = FALSE]
               /\ nextMe' = [nextMe EXCEPT ![G] = FALSE]
               /\ nextThem' = [nextThem EXCEPT ![G] = FALSE]
               /\ grace' = [grace EXCEPT ![G] = FALSE]
               /\ drift' = FALSE
               /\ UNCHANGED <<seen, drifts, fate, result, toggles, stale>>
          [] msg.type \in {"duel", "over"} ->  \* guest: the host's word on how the duel or match ended
               /\ chan' = c1
               /\ IF st[G] = "playing" /\ msg.m = m[G] /\ (msg.type = "over" \/ msg.k = k[G])
                  THEN /\ result' = [result EXCEPT ![G][Round(G)] = msg.w]
                       /\ st' = [st EXCEPT ![G] = IF LastDuel(G) THEN "over" ELSE "between"]
                       /\ nextMe' = [nextMe EXCEPT ![G] = FALSE]
                  ELSE UNCHANGED <<result, st, nextMe>>
               /\ UNCHANGED <<m, k, ready, seen, nextThem, wover, drift, drifts, fate, grace, toggles, stale>>
          [] msg.type = "next" ->
               /\ chan' = c1
               /\ IF st[p] = "between" /\ nextMe[p]
                  THEN BeginDuel(p)
                  ELSE /\ nextThem' = [nextThem EXCEPT ![p] = TRUE]
                       /\ UNCHANGED <<st, k, nextMe, wover, grace, drift>>
               /\ UNCHANGED <<m, ready, seen, drifts, fate, result, toggles, stale>>

(* Nothing left to do: neither side is in a match and no message is on its way. *)
Done ==
  /\ \A p \in Ps : st[p] \in {"menu", "over"}
  /\ chan["HG"] = <<>> /\ chan["GH"] = <<>>

Next ==
  \/ \E p \in Ps : Toggle(p) \/ Rematch(p) \/ WorldEnd(p) \/ NextReady(p) \/ Receive(p)
  \/ Drift \/ Resync
  \/ Done /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars

(* Both screens show the same result for every duel and match. *)
ResultsAgree ==
  \A r \in Rounds : result[H][r] # None /\ result[G][r] # None => result[H][r] = result[G][r]

(* A match starts only on a "ready" the guest gave after the last match began. *)
FreshReady == ~stale
=============================================================================
