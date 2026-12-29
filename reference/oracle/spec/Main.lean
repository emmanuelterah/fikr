import Spec
open Lean (Json)

/-- Reads one JSON value per line and answers each with one line. Keep this file free of business rules. -/
def main : IO Unit := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  repeat
    let line ← stdin.getLine
    if line.isEmpty then break
    match Json.parse line with
    | .ok j => stdout.putStrLn (answer j).compress
    | .error e => stdout.putStrLn (Json.mkObj [("unreadable", .str e)]).compress
    stdout.flush
