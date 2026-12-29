import Lean.Data.Json
open Lean (Json)

/-!
# Wallet transfer

The rules for moving money between two wallets, in whole cents. Pure and total: every input has exactly one answer.
Lean's `Int` has no upper limit, so every limit the real system has must be written here.
-/

namespace Wallet

/-- R2, R7: no wallet may hold more than this. -/
def maxBalance : Int := 100000000

/-- R5: the most one wallet may send in a day. -/
def dailyLimit : Int := 5000000

/-- Why a transfer is refused. When several apply, the first in this order is the answer. -/
inductive Error
  | malformed
  | invalidState
  | frozen
  | invalidAmount
  | dailyLimit
  | insufficientFunds
  | receiverFull
  deriving Repr, DecidableEq

def Error.code : Error → String
  | .malformed => "MALFORMED"
  | .invalidState => "INVALID_STATE"
  | .frozen => "FROZEN"
  | .invalidAmount => "INVALID_AMOUNT"
  | .dailyLimit => "DAILY_LIMIT"
  | .insufficientFunds => "INSUFFICIENT_FUNDS"
  | .receiverFull => "RECEIVER_FULL"

structure Request where
  sender : Int
  receiver : Int
  sentToday : Int
  frozen : Bool
  amount : Int
  deriving Repr

structure Result where
  sender : Int
  receiver : Int
  sentToday : Int
  deriving Repr

/-- What the stored numbers must look like before anything else is considered. -/
def validState (r : Request) : Prop :=
  0 ≤ r.sender ∧ r.sender ≤ maxBalance ∧ 0 ≤ r.receiver ∧ r.receiver ≤ maxBalance ∧ 0 ≤ r.sentToday

instance (r : Request) : Decidable (validState r) := by unfold validState; infer_instance

def transfer (r : Request) : Except Error Result :=
  if ¬ validState r then .error .invalidState
  else if r.frozen then .error .frozen
  else if r.amount < 1 then .error .invalidAmount
  else if r.sentToday + r.amount > dailyLimit then .error .dailyLimit
  else if r.sender < r.amount then .error .insufficientFunds
  else if r.receiver + r.amount > maxBalance then .error .receiverFull
  else .ok {
    sender := r.sender - r.amount
    receiver := r.receiver + r.amount
    sentToday := r.sentToday + r.amount
  }

/-! ## Proven for every possible request, not only the tested ones -/

/-- Money is neither created nor lost. -/
theorem transfer_conserves (r : Request) (s : Result) (h : transfer r = .ok s) :
    s.sender + s.receiver = r.sender + r.receiver := by
  unfold transfer at h
  repeat' split at h
  all_goals first | contradiction | (injection h with h; subst h; simp only; omega)

/-- After a transfer, both wallets are still within their limits. -/
theorem transfer_stays_valid (r : Request) (s : Result) (h : transfer r = .ok s) :
    0 ≤ s.sender ∧ s.sender ≤ maxBalance ∧ 0 ≤ s.receiver ∧ s.receiver ≤ maxBalance ∧ s.sentToday ≤ dailyLimit := by
  unfold transfer at h
  repeat' split at h
  all_goals first
    | contradiction
    | (injection h with h; subst h; simp_all only [validState, maxBalance, dailyLimit, Decidable.not_not]; omega)

/-- A frozen wallet never sends anything. -/
theorem frozen_never_sends (r : Request) (s : Result) (hf : r.frozen = true) : transfer r ≠ .ok s := by
  intro h
  unfold transfer at h
  split at h
  · contradiction
  · simp_all

/-! ## Reading and writing JSON -/

/-- A whole number. Text, null, true and 1.5 are all malformed. -/
def intField (j : Json) (name : String) : Except Error Int :=
  match j.getObjVal? name with
  | .ok (.num ⟨n, 0⟩) => .ok n
  | _ => .error .malformed

def boolField (j : Json) (name : String) : Except Error Bool :=
  match j.getObjVal? name with
  | .ok (.bool b) => .ok b
  | _ => .error .malformed

/-- R1: exactly these fields, each of the right type. -/
def decode (j : Json) : Except Error Request := do
  match j with
  | .obj fields => if fields.size ≠ 5 then throw .malformed
  | _ => throw .malformed
  return {
    sender := ← intField j "sender"
    receiver := ← intField j "receiver"
    sentToday := ← intField j "sent_today"
    frozen := ← boolField j "frozen"
    amount := ← intField j "amount"
  }

end Wallet

/-- The one entry point Main.lean calls: any JSON in, `{"ok": …}` or `{"error": "CODE"}` out. -/
def answer (j : Json) : Json :=
  match Wallet.decode j >>= Wallet.transfer with
  | .ok s => .mkObj [("ok", .mkObj [
      ("sender", .num s.sender), ("receiver", .num s.receiver), ("sent_today", .num s.sentToday)])]
  | .error e => .mkObj [("error", .str e.code)]
