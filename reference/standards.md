# Code standards

These hold for all code written in a Fikr run. Where the project's own written rules (CLAUDE.md, AGENTS.md, CONTRIBUTING, linter settings) say something else, the project wins. They apply to what this run adds or changes. Do not rewrite old code to match them unless the plan says so.

`check` enforces the lines marked **[checked]**. The reviewer judges the rest.

## Written for people

Someone who has never seen this code will have to fix it at night. Write it for them. Where another rule here would make the code harder to follow, this one wins, except for correct data and security.

- **The simplest design that meets the plan.** Fewer files, fewer layers, fewer ideas. A pattern, a generic helper or a new abstraction needs a problem that exists today.
- **A function reads from top to bottom** and fits on a screen. Return early instead of nesting, and stay at three levels at most. **[the script points out what is far beyond that]**
- **Name the steps.** Give a result in between a name, so that a debugger can show it. No long chains, nested conditions in one expression, or tricks that need a second look.
- **No surprises.** A function does what its name says and nothing else. What it changes is visible where it is called.
- **Say why, where nobody could guess.** One line inside the code may give the reason for something that looks odd: `// Why: the bank rounds half up, unlike Math.round for negative amounts`. Never what the code does. **[checked]**

## Design: SOLID and separate concerns

- **One reason to change.** A function or class does one job. If describing it needs "and", split it.
- **Keep the layers apart.** Business rules, storage, outside services, and input or output (HTTP handlers, screens, command line) live in separate modules. A rule never contains a query, a request object or a component. A handler reads input, calls one operation, and shapes the answer.
- **Point dependencies inwards.** Business rules know nothing about the database or framework. They receive what they need as arguments, or through a small interface that they define and the outer layer fulfils. Create the concrete parts in one place at the edge.
- **Extend without rewriting.** When a new variant would add another branch to the same `if` or `switch` in several places, give the variants a common interface instead.
- **Subtypes keep the promise** of what they replace: same meaning, no surprising refusals, no new kinds of error.
- **Small interfaces.** Nobody depends on methods they do not use.
- **One home for each rule.** If the same decision exists twice, the copies will drift. Look for the existing one first.

SOLID serves change, so do not build for change nobody expects. No interface with a single implementation unless it separates a layer or makes a test possible. No factory, base class or configuration "for later". Three plain lines beat a clever abstraction.

## Data: ACID

For every operation that writes to a database:

- **Atomic.** Writes that belong together share one transaction. Any failure rolls all of them back.
- **Consistent.** The database itself holds the rules that must never break: foreign keys, unique, not null, check. Code checks alone are not enough, because other code will write too.
- **Isolated.** Decide what happens when two requests arrive at once. Reading a value, deciding, and writing it back needs a row lock, a version check, one conditional update, or a stricter isolation level. A unique constraint beats "check whether it exists, then insert".
- **Durable.** Report success only after the commit.

Also:

- Keep transactions short. Never call another service, send mail or wait for a user inside one.
- A database transaction does not cover other systems. When a write must also reach another service, record the intent in the same transaction and send it afterwards, with retries.
- Make anything that may be retried safe to run twice, with an idempotency key or a unique constraint.
- Test the rollback: make the second write fail and assert that the first is gone.
- If the store has no transactions, the plan says what happens after a half-finished write.

## At the same moment

Two requests, two clicks, two workers or a retry will one day run the same code at once. The plan's "At once" line says what they could break. This covers everything shared: rows, files, caches, counters, and variables that live longer than one request.

Take the first of these that fits, since the earlier ones leave less to get wrong:

1. **Share nothing.** Pass values along instead of keeping them in a module or a global.
2. **Let the database refuse it**: a unique constraint, a check, a foreign key.
3. **One statement that checks and writes**: `UPDATE wallet SET balance = balance - 80 WHERE id = 1 AND balance >= 80`, and look at how many rows it changed.
4. **A row lock or a version column**, when several steps are needed. A transaction alone does not stop two requests from reading the same old value: tried on PostgreSQL, two payments at once both went through in 49 of 50 tries.
5. **A lock or queue of its own**, only when nothing above works.

Never read, wait, and then write what you read. Between those lines, somebody else was there.

**Prove it with a test** for each write that two could reach: start both, wait for both, and check the final state, not only the answers.

    const results = await Promise.allSettled([pay(db, 'w1', 80), pay(db, 'w1', 80)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(await balance(db, 'w1'), 20);

Run it against the real database engine, in a temporary database. A stand-in in memory answers one after the other and hides the race. Where only a stand-in is possible, make it wait between the read and the write.

Two things make such a test pass by luck. In the first round the other connections are still being opened, so **repeat it 10 times or more**, each time with fresh records. And rows block each other (a deadlock) only when there are many, so use 100 rather than 2. Then take the protection away and run it several times. It has to fail every time, or it proves nothing.

## Size and speed

First ask how many there will be. The answer decides, and the plan holds it in its Scale line.

- **Take the simplest thing that is fast enough at that size.** For a few dozen items, a plain loop beats every clever structure. For what grows with users, orders or time, the way it grows matters more than any detail.
- **Nothing twice for every item.** No search through a list, query, request or sort inside a loop over data that grows. Build a Map or Set once, fetch the rows together, or let the database join. **[checked for queries. The script points out the rest, and the reviewer judges it]**
- **No N+1, also where it does not show.** A query can hide in a helper, or in a field that the ORM loads when it is read. So each list that comes from a database has a test that counts the queries with few records and again with many, and expects the same number:

      const queriesFor = async (n) => { const db = counting(await shopWith(n)); await listOrders(db); return db.count; };
      assert.equal(await queriesFor(50), await queriesFor(2));

  Count where the queries leave: the log or event of the driver or ORM, or a thin wrapper around it.
- **Use what exists** before writing your own: the sort, the search, the heap and the text functions of the language, and the indexes of the database. Write an algorithm yourself only when nothing fits, name it in the docstring, and test it against a slow and obvious version.

| To do | Use |
| :- | :- |
| Look up by a key | A Map, or a database index |
| Ask whether something is in there | A Set |
| Look up in data that is sorted and rarely changes, or find a range | Binary search. Sorting only to search once costs more than it saves |
| Get the smallest or largest few of many | A heap, or `ORDER BY` with `LIMIT` |
| Join two lists | A Map of one, then one pass over the other |
| Take from the front | A queue, not `shift()` on a long array |
| Find what depends on what, or a way through | A graph with a breadth-first or topological walk |
| Find by the beginning of a word, or by words in texts | A sorted list or trie. The full-text index of the database |
| Avoid the same slow work again | A cache, only with a limit and a rule for when it is out of date |

- **The database does the work** where the data is: filter, join, count and sort there, with an index for every column that a growing table is searched or joined by. Lists that grow are read page by page.
- **Measure before you make code harder to read** for speed, and keep the numbers in the commit message. Where the plan names a large size, one test runs with that much data.

## Errors

- **Specific types.** Each kind of failure a caller could treat differently has its own type, in a small family for the module, such as `InsufficientFundsError`. **[checked: no bare or catch-all handlers, no throwing the general type]**
- **Say what a debugger needs.** What was being done, with which identifiers, what was expected and what was found: `Transfer 8123 refused: wallet 42 holds 1500, needs 2000`. Carry the values as fields too, not only in the text. **[checked: no empty phrases such as "Something went wrong"]**
- **Keep the cause.** When you translate an error, chain the original (`raise … from e`, `{ cause: e }`, `%w`).
- **Catch only what you can handle,** as close as possible to where you can handle it. Otherwise let it pass. Never swallow one. **[checked: no empty handlers]**
- **Different failures, different treatment.** Bad input: refuse it and name the field. Not found, conflict, not allowed: distinct answers. Temporary failure of another service: a time limit, a few spaced retries, then a clear error. A broken assumption in our own code: fail loudly.
- **One boundary per entry point** may catch everything, to log it with its trace and return a safe answer. Mark that line, see below.
- **Two audiences.** The log gets the detail. The user gets a plain message and a reference number, never a stack trace, query or internal path. Neither gets passwords, tokens or personal data that is not needed.
- Log an error once, where it is handled.
- Every error path that matters has a test that checks its type and its details.

## Documentation in code

Say it once, briefly, in the docstring. Use the form the language has for it: a docstring in Python, JSDoc in JavaScript and TypeScript, Javadoc, KDoc, PHPDoc, `///` in C#, Rust and Dart, the comment above the declaration in Go and Ruby.

- Every public module, class and function has one. **[checked for Python, JavaScript, TypeScript, Go, Java, C#, PHP and Rust]**
- **One line** on what it does. A second only if a caller would otherwise get it wrong. Two is the most. **[checked]**
- After that, sections for arguments, results and errors, only where names and types do not already say it: units, limits, what an empty value means, which error comes when. With such sections, a line or two on how it works may join the text above them.
- **Only the code as it is now.** Never its history, what it replaced, the phase, stage or task that made it, the plan, the review, or what comes later. That belongs in the commit message. **[checked]**
- **No other comments**, in tests too: no notes inside functions, no section banners, no commented-out code, no TODO. Where a comment seems needed, a better name or a small function with its own docstring says it better. **[checked]**
- Instructions that tools read, such as `//go:build`, and licence headers are fine.

Good:

    def refund(order_id: str, amount: int) -> Refund:
        """Refunds part of a paid order.

        Args:
            amount: Cents, at most what is left of the payment.

        Raises:
            RefundTooLargeError: More than what is left was asked for.
        """

Bad:

    def refund(order_id, amount):
        """Refund function added in phase 2 of the payments work.

        This was previously part of the checkout module and has been moved here so
        that it can be reused. It first loads the order, then checks the amount.
        Partial refunds will be improved later.
        """
        # load the order
        order = load(order_id)

## Linting

- Follow the language's normal style and the project's linter and formatter settings. The linter is one of the run's checks, with warnings as failures where it can.
- Never silence the linter or type checker, or loosen its settings, to get a pass. **[checked: no new suppressions]**

## Exceptions to a checked rule

A real exception carries its reason on the same line or the line above. It is the one comment that is always allowed:

    except Exception as error:  # standards-ok: last boundary of the job runner, logs and re-raises

Every one of these appears in the final report, so the user sees it. It is for true boundaries and generated or framework-required code, never for convenience.
