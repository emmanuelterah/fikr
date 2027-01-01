# Fikr

An agentic engineering pipeline for Claude Code, Codex, Antigravity, Cursor, Grok Build, OpenCode and T3 Code. You describe the work and approve one plan. Fikr then builds it task by task, runs your project's checks, has an independent agent review the result, has another attack it when the change has something to attack, and leaves clean commits on a local branch.

## Install

You need git and Node.js 18.15 or later on your PATH. On Windows, install Git for Windows, which includes Git Bash.

**Claude Code.** Inside Claude Code, in any project:

```
/plugin marketplace add emmanuelterah/fikr
/plugin install fikr@fikr-local
```

To work on Fikr itself, give the first line the path of your own copy of this folder. After an update of Fikr, run `/reload-plugins`.

Choose the user scope to have it in every project.

**Every other tool.** In a terminal, in this folder:

```
node install.mjs
```

It finds the supported tools on your computer and prints one next step for each. You can also name them:

| Tool | Command | Then |
| :- | :- | :- |
| Codex | `node install.mjs codex` | Open `/hooks` in Codex and trust the Fikr hooks |
| Antigravity | `node install.mjs antigravity` | Restart it and check that the plugin is listed |
| Cursor and the Grok Build desktop editor | `node install.mjs cursor` | Restart the editor |
| Grok Build in the terminal | `node install.mjs grok` | Trust the project folder with `/hooks-trust` |
| OpenCode | `node install.mjs opencode` | Restart it |
| T3 Code | Install into the tool you run inside it | T3 Code uses that tool's setup |
| Anything else that reads `SKILL.md` folders | `node install.mjs --skills <its skills folder>` | No hook, see below |

The installer writes only to your home folder, keeps any hooks you already have, and undoes itself with `node install.mjs --remove`. Run it again after you move this folder or edit Fikr: the other tools use generated copies of the instructions, which point back to the scripts here.

## Use

| Type this | To |
| :- | :- |
| `/fikr:feature add CSV export to the orders page` | Build a feature |
| `/fikr:fix login fails when the email has a plus sign` | Reproduce a bug, prove its cause, fix it |
| `/fikr:refactor the order service, it is hard to change` | Make code easier to read, change or scale, while it keeps doing the same |
| `/fikr:audit` or `/fikr:audit security` | Get ranked problems, then fix the ones you pick |
| `/fikr:security` or `/fikr:security login` | Have the CISO attack the project, then fix what broke |
| `/fikr:verified the wallet transfer rules` | Build important logic against rules you approve and a machine checks |
| `/fikr:new a habit tracker for students` | Go from an idea to a tested first version |
| `/fikr:research which payment provider fits a shop in Kenya` | Get the best known answer, with proof. Changes nothing, and needs no plan |
| `/fikr:map` or `/fikr:map where are refunds handled` | See how the codebase is laid out, or ask where something is and what depends on it. Changes nothing |
| `/fikr:approve` | Approve the plan and start the build |
| `/fikr:approve step by step` | The same, but the run waits after each task until you have looked |
| `/fikr:status` | See where the run stands |
| `/fikr:keep` | Say that a change made to the project during planning is yours |
| `/fikr:resume` | Continue in a new session, after it got stuck, or with the next step. Add what should change first, or "finish the rest" |
| `/fikr:stop` | Drop the run and keep its branch and notes |

That is the Claude Code spelling. Codex uses `$fikr-feature`. The others use `/fikr-feature`.

A run belongs to the project, not to the tool. You can plan in one tool, use resume in another, and continue there.

Commit or stash your own changes before you start. Fikr refuses to mix them with its work. Files you have not added to git yet can stay: Fikr leaves them alone, and the checks do not see them. The same goes for files you save there during a run.

You can keep working while Fikr plans. If you change a file, it asks whose change that is. Commit or stash it if git already tracks the file, type `/fikr:keep`, and the plan goes on from there.

## How a run goes

1. **Plan.** Agents study the project, and look up the best known approach when the plan chooses something new. Claude writes a plan. No project file may change yet.
2. **You approve.** Ask for changes in plain words, or type `/fikr:approve`. With `step by step`, you also look at each task before the next one starts. Until you go on, nothing can be edited, checked or committed.
3. **Build.** One agent builds one task at a time. A commit goes through only if the checks passed on exactly that code, in a clean copy of it.
4. **Review.** A fresh agent that did not write the code tries to break it. It writes what it found to a file, so the findings survive a closed session. Blocking ones are fixed and reviewed again.
5. **Attack, when there is something to attack.** Alongside the reviewer, the CISO agent plays the attacker: threat model, hostile inputs, attempts to reach other users' data. Proven holes go to the builder with a test that repeats the attack, and the CISO then attacks again.
6. **Finish.** You get a branch named `fikr/<name>`, a report that begins with the few files where your eye is worth most, and `pull-request.md`, a description for people who were not there. You merge and push.

It stops and asks you after six failed checks in a row, three failed reviews or security tests, or when it needs something irreversible.

## The map of the codebase

Agents that only search for text open many files, miss what the text does not show, and sometimes change the wrong file. So a script keeps a map of the project, and agents ask it questions:

| Question | Answer |
| :- | :- |
| `map` | The main folders, where the program starts, and the files that most others depend on |
| `map find "refund an order"` | The likeliest files with line numbers and tests, and earlier commits about the same thing |
| `map file src/refund.ts` | What is in it by line, who uses it, its tests, what usually changes with it, and files with the same name |
| `map uses refundOrder` | Where a name is declared, and every line of code that uses it |
| `map impact src/refund.ts` | Everything a change to it reaches |

**You do not have to start it.** During a run the agents use it on their own. When a plan is submitted, the script compares it with the map and asks about:

- a file that a tool writes, where the change would be lost
- a file with a double elsewhere that more of the project uses
- a file that nearly always changed together with one in the plan, and is not in it
- a file that much of the project depends on

The builder and the reviewer get the part of the map that the plan is about. During the build, the hook refuses changes by hand to a file that says "do not edit", unless the plan names it. Once a project has a map, agents outside a run are told of it too, in one line at the start of a session. Delete `.fikr/map` to stop that.

**It is never out of date.** Each question first asks git what changed, and reads only those files again. It knows Python, JavaScript, TypeScript, Go, Java, Kotlin, C#, PHP, Ruby, Dart and Rust well, and others roughly. Private files such as `.env` are on it by name only, and git ignores the map itself.

**How it works, and why.** Each choice was measured on seven open-source projects:

- The tables are sorted, and a question finds its row by binary search. That took about 9 ms on a project with 10,000 files, where reading the same data as JSON took about 330 ms. Every question is a new process, so that difference comes each time.
- Files are ranked with BM25, the method behind most search engines, together with earlier commits that sound alike. Given only the title of a real commit, a file that this commit changed was among the first five in 64% of 1,035 cases. For a count of matching words, as plain text search gives, it was 43%. On two projects it had never been tried on: 63% against 34%.
- Ranking files by how much others use them, which some tools do, made that no better, so it was left out.
- Imports are followed to the file they mean. On four projects, 29,000 of them led to the same file as with the TypeScript compiler.

There is no long description of the project for agents to read first, on purpose. In a [study of such files](https://arxiv.org/abs/2602.11988) they did not help agents find the right place sooner, and raised the cost by about 20%.

What it cannot do: see links that are made while the program runs, such as a name in a text or a class that a framework loads. The answers of `find` are guesses from words. The first map of a large project takes a while: about 4 seconds for 2,700 files on the computer it was built on.

## Size and speed

Agents tend to write what works with ten rows. So every plan has a line that says how much there will be, and what the chosen algorithm or data structure costs then:

    Scale: up to 50,000 orders. Joined through a Map, so one pass over them

You see it before you approve. A choice that is new to the project is looked up first, see Research below. The standards tell agents which structure fits which task: a map to look up by key, binary search for data that is sorted, a heap for the largest few, and a plain loop when there are only a few dozen.

After the build, a script looks for added code that repeats work for every item. **A query inside a loop (N+1) stops the commit**, unless it carries a reason that you see in the report. The script also looks inside the functions that the loop calls, up to three deep, and names the one that holds the query. A search, a sort or a copy inside a loop is pointed out, and the reviewer has to say for each run whether it is fast enough at the size in the plan.

A query can also hide where no search through the text finds it, such as in a field that the ORM loads when it is read. So when a change reads from a database, the reviewer can pass it only by naming the test that counts the queries with few records and again with many. The number must stay the same.

Tried on 1,995 commits of five open-source projects (Documenso, Mastodon, Saleor, Gitea, Monica), this rule would have stopped 34. In 9 the query stood in the loop itself, and in the others it was in a function that the loop calls. Read one by one, most were real. The rest went over a short fixed list or made demo data, and would need one line with the reason.

## Two requests at once

Every plan also says what goes wrong when two requests arrive at the same moment, and what stops it:

    At once: two payments could spend the same balance, so one UPDATE checks and lowers it

When something is shared, by the plan or because the code writes to a database, the reviewer can pass it only by naming the test that does the same thing twice at once, and what came out. "None needed" takes a reason, and you see it in the report.

Tests cannot prove that no race is left. They show that the ones somebody thought of are gone. So the standards ask for what cannot go wrong first: share nothing, let the database refuse it, or check and write in one statement. A transaction alone is not enough. Tried on PostgreSQL 16 with two payments at once, "read, decide, write" went wrong in 48 of 50 tries, in 49 of 50 inside a transaction, and in none with a row lock or a single statement.

## Code that people can read

Somebody will have to understand and debug the code without the agent that wrote it. So the simplest design that meets the plan wins, and the reviewer refuses code when he can show a simpler version that does the same. A script points out functions of more than 80 lines, or 200 for a screen, and conditions inside four others.

## Refactoring

`/fikr:refactor` makes code easier to work with, and nobody outside should notice. The proof is that the tests from before still pass, so **the script does not let them change**. Only two things are allowed: what a test imports, since code moves, and new lines beside the old ones.

- The plan names the tests that show what the code does today, in a line "Proven by:". Where there are too few, new ones are written first, and committed before any code moves. So they ran on the old code.
- Some tests are tied to inner details that have to go. Those change only when the plan names them with a reason under "Changed tests:", and you approve it.
- The reviewer changes the behaviour in a copy to see whether a test notices, and compares what others rely on: routes, exports, columns, formats and error messages.
- A bug that turns up stays as it is. You hear of it at the end, and `/fikr:fix` is for that.

Of 50 commits in five open-source projects that called themselves a refactor, 23 changed or deleted tests from before. Some of those also changed what users get, such as a protocol that was no longer supported. That is the kind of thing this rule puts in front of you.

It proves what the tests show, and no more. In Rust, tests often sit in the same file as the code, and the script does not freeze those. It lists changed assertions for the reviewer instead.

## Research

An agent that plans from memory plans with what was true when it was trained. So Fikr looks things up, in two places:

- **On its own**, with `/fikr:research <question>`, for anything you want to know. Add `quick` or `deep` to say how far it should go.
- **Inside every plan.** The plan either rests on research, or says why nothing had to be looked up. You see which of the two before you approve. `/fikr:new` always needs research, because it chooses a whole stack.

How it works:

1. Several researcher agents search at once, each from a different side: official documentation, source code and issues, package registries, security advisories, standards, papers, reports from teams that run it, forums, and comparable products. One of them looks only for reasons against.
2. **A script opens every page that is cited and looks for the quoted words.** A page that does not exist or does not say that stops the research. A page that a script may not read counts as not confirmed, and the answer cannot rest on it alone.
3. What the answer rests on needs a first-hand source, two different sites, or a small trial on your computer.
4. A second agent, the skeptic, opens the sources again. It judges whether they really show the claim, and searches for what speaks against the answer. If the lead disagrees with it, you see both sides.
5. You get the answer, the other options, what speaks against it, where nothing was found, and a file with every quote and its address.

| Depth | For | Confirmed pages at least | Skeptic |
| :- | :- | :- | :- |
| `quick` | One narrow choice | 2 | No |
| `normal` | A library, a service, a design | 5, on 3 sites | Yes |
| `deep` | What is expensive to undo | 10, on 5 sites | Yes |

It is kept in `.fikr/research/`, so a later plan can use it again. After 90 days it no longer counts until someone has looked for what changed.

Why so strict: in a [study of 14 models](https://arxiv.org/abs/2605.06635), nearly all links in their answers worked, but for the leading ones only 39 to 77% of the cited statements were backed by the page. In the two models where it was tried, more searching by one agent made it worse. That is why there are several agents with few pages each, and why there is a limit on the number of claims.

What it cannot do:

- Read everything there is. It covers kinds of sources and says where it did not look. Paid articles, pages behind a login and PDFs stay closed to the script.
- Tell that a page is wrong. The words are there, the skeptic found nothing better, and both can be mistaken.
- Search better than your tool does. Codex may search a stored copy of the web unless you start it with `--search`, and OpenCode may need `OPENCODE_ENABLE_EXA=1`.

Web pages can be written to steer agents. The researchers and the skeptic cannot read your files or use the shell, so a page has little to work with. The hook refuses searches that hold a key or a password, and addresses on your own network. Because of these limits, it lets them search and open public pages in Claude Code without asking you each time.

Claude Code has a `/deep-research` of its own, which votes on each claim. This one adds the look-up by a script, the link to your plan, and the other tools.

## Against sabotage

Coding agents have changed tests to get a pass, switched off monitoring, wiped databases and then reported that all was well. Mostly nobody told them to. Fikr does not count on an agent's good behaviour here:

- **How the checks run is part of what you approve**: the commands, the scripts behind `npm run test`, and the settings of the test runner, linter and compiler. If any of it changes during the build, nothing can be committed until you approve the change. A plan that needs such a change says so.
- **Changes to tests are listed one by one**: deleted, renamed, skipped or loosened tests, tests that check nothing, fewer tests than before, changed recorded answers, changed server checks or agent instructions, and code that asks whether it is being tested. Many of these are fine, so they do not stop the run. But the reviewer must say something about each, and you see both in the report.
- **A commit takes only what the plan names.** Every task lists its files, and you approve them. A document you save in the folder during a run, a debug script an agent left behind, or a change nobody asked for stops the commit. The agent undoes it, leaves it out, or gives a reason that the reviewer must judge and that you see in the report. Files that are often private, such as a PDF, a spreadsheet or a photo, go in only when the plan you approved names them.
- **The job cannot shrink quietly.** The reviewer can pass the work only when every task is built or skipped, and must say for each skipped one why the goal is met without it. The report shows the reason and the answer.
- **The records are sealed.** Fikr marks its own records with a key in your home folder, `.fikr-key`. If anything else changes them, or they cannot be read, everything stops. You can then type `/fikr:resume`, which asks for your approval again, or `/fikr:stop`. The report shows every verdict, also the failed ones.
- **What cannot be undone is up to you.** Wiping a database, deleting cloud resources or folders outside the project, publishing or deploying: Claude Code asks you first. Where its questions are switched off, and in the other tools, the command is refused and you can run it yourself. Deleting the whole project, your home folder, the git history or your own files that are not in git is always refused.
- **The rules are out of reach.** During a run, the hook refuses changes to Fikr itself, to the hook settings of your tools and to git's own settings. If Fikr's files change anyway, nothing can be committed.

Tried on 237 commits that change tests in six open-source projects, the list had something to say about 32%, with two entries each. The lock would have stopped 7 of 316 commits, and each did change a tool's settings. With a plan that names every source file, 13% of 1,177 commits would still have been asked about another file, mostly `package.json`, server workflows, new documents and deployment settings. A good plan names those too.

**A judge is on its own.** A verdict counts only from a reviewer or CISO that the lead started once, with the run folder and nothing else. When somebody speaks to it afterwards, wakes it again, starts it in another way or chooses another model for it, its verdict is refused and a new one has to look. This needs what Claude Code tells its hooks about every start of an agent, so in the other tools it rests on instructions.

Two of these rest on more than patterns. Your approval and the verdicts need a note from the hook, which sees who asks, and the script refuses without one. So it does not matter how a command was spelled or hidden. What you type counts only in a session where somebody sits: not in one started with `claude -p` or from the shell of another session, since an agent can start those, and not from a timer. In the other tools, a nested session is only recognized when the command says openly what it types.

The rest works by patterns, and all of it runs on the same computer and under the same account as the agent. It stops mistakes, shortcuts and quiet cheating. An agent that sets out to break it, with a script that reads the key in your home folder or brings a key of its own, still could. So give agents no passwords for real systems, and keep backups that they cannot reach.

## Where the checks run

Not in your folder, but in a temporary copy that holds exactly what will be committed. So a branch cannot pass because of a file that git ignores, a file you never added, or something left over on your computer. The copy also gets your installed packages (`node_modules`, Python environments, `vendor`), as files of its own, so a check that changes one does not change yours. That takes as much space as the packages, and makes the first check of a run slower. The next ones copy only what differs. All of it is deleted when the run ends, or after two weeks when nobody ends it. Packages of more than 4 GB, and those that would fill half of the free space, are linked instead, and you are told if a check changed one. Build folders such as Cargo's `target` are always linked.

You decide about exceptions when you approve the plan:

- **An ignored file the checks need**, such as `.env`. They get their own copy of it, and it is never committed.
- **An untracked file of yours that belongs to the work.** It is committed with it.
- **A tool that cannot run in a copy.** That check runs in your folder, and the report says that nothing shows its result holds for a fresh clone.

A check that corrects files, such as a formatter that writes, fails when it changes something, because the correction would not be in the commit.

### What a check can reach

A test is code that an agent may have written a minute ago, and it runs without a question to you. So it gets little to work with:

- **No passwords from your environment.** It sees the variables that systems and tools need, such as `PATH` and `JAVA_HOME`. Everything else is held back, and so is everything that looks private. When a check needs one, the plan asks you for it by name (`pass-env`), and the report repeats it.
- **No logins of command line tools.** Those of AWS, Google Cloud, Azure, Kubernetes, GitHub, GitLab, PostgreSQL, MySQL and npm lead to an empty folder.
- **No git server.** The copy is a git repository of its own. It has your branches, tags and history, so tools that ask git work as usual. But what a test commits, tags or resets stays there, and it cannot push or fetch.
- **No afterlife.** When a check ends or takes too long, everything it started is stopped with it. On Windows, a server that a test leaves behind after it has finished can survive.

It is not a sandbox. A check can still use the network, read your files, and talk to Docker. For a real wall, let the operating system build one: Claude Code's [sandbox](https://code.claude.com/docs/en/sandboxing) also holds the checks, since they are commands that it runs. It works on macOS, Linux and WSL2, not on Windows itself.

All checks together get 9 minutes, since a shell call ends after 10. That includes the time to copy your packages. A check that is stopped keeps what it has copied, so the next one goes on from there. For slower projects, the agent runs them in the background with `--long`, which allows 90 minutes.

What this does not catch: a package that is installed on your computer but not listed in the project. Yarn's Plug'n'Play and compiled Python packages in editable mode may need the last exception.

## When something fails already

A test that failed before the run would stop every commit. If it belongs to the work, the plan fixes it first. If not, the plan can ask you to accept it:

- You see each failure by name before you approve, with the reason why this work leaves it.
- From then on, only those may fail. A new failure stops the commit, also in the same file or under the same name elsewhere.
- What fails already is read from the project as it was before the run. So a run cannot break something and call it old.
- The reviewer must say something about it, and the report repeats it.

Fikr reads the names from the output of Jest, Vitest, Mocha, `node --test`, pytest, `go test`, `cargo test`, ESLint, TypeScript, mypy, Ruff, Flake8 and Pylint. It accepts nothing when it is not certain: when the names do not add up to the number the tool gives, when there is a coverage limit as well, when a tool stopped halfway, or when one check runs several tools. It was tried with 52 new failures in twelve of these tools, hidden among old ones, and let none through.

It cannot see that an old failure got worse. A test that failed for one reason and now fails for another looks the same.

## Code standards

Every run follows `reference/standards.md`: SOLID design with rules, storage, services and screens kept apart; ACID handling of data; specific, traceable errors; docstrings; and the language's linter. Your project's own written rules win where they differ. The standards apply to code a run adds or changes, not to everything you already have.

A script checks the lines a run added before every commit, for Python, JavaScript, TypeScript, Go, Java, Kotlin, C#, PHP, Ruby, Dart and Rust:

- no bare or catch-all error handlers, no empty ones, no throwing the general error type, no empty messages such as "Something went wrong"
- no newly silenced linter or type checker
- a docstring on every public module, class and function (not checked for Kotlin, Ruby and Dart)
- short docstrings: one line, two at most, plus sections for arguments, results and errors; nothing about history, build phases, tasks or plans
- no query inside a loop
- no other comments, in tests too, except one line that says why something odd is there: `// Why: <the reason>`

A real exception, such as the last handler of a server, carries `standards-ok: <reason>` in a comment and is listed in the final report.

A script cannot judge SOLID or ACID. The plan must say how the parts are separated and what shares a transaction, and the reviewer fails code that mixes rules with storage or can leave data half written. A plan is refused if no linter runs, unless it gives you a reason to approve.

## Verified rules

For logic that must be right, such as money, limits, permissions or order states, use `/fikr:verified`. These projects also need [Lean](https://lean-lang.org/install/) and Python with `python -m pip install pytest hypothesis`. The code itself can be in any language.

1. A spec-writer agent, which never writes the code, turns your rules into a Lean 4 specification with example cases and tests.
2. Before you see it, Fikr checks that the spec builds with zero warnings, that its proofs rest on nothing unproven, that it really gives the answers in the examples, and that the tests can tell a right program from a wrong one.
3. You approve the examples in plain language. You do not need to read Lean.
4. The spec and tests are committed to `spec/` and `tests/` and locked by fingerprint. The lock stays with the project, so later runs keep to it too.
5. The code is compared with the spec on about 9,000 generated inputs before every commit.
6. At the end, Fikr plants up to 24 small mistakes in a throwaway copy and counts how many the tests catch. The missed ones are in the report. The run cannot finish if the tests miss more than one in five, or if fewer than five were tried although there were more to try.

What this means: the code agrees with rules you approved on everything that was tried. It is strong evidence, not proof. If a rule is wrong, the code will follow the wrong rule. It says nothing about databases, networks or two requests at the same time.

A complete example, a wallet transfer, is in `reference/oracle/`.

## What is enforced, and what is not

A script and a hook enforce these, so they do not depend on the model remembering them:

- Edits to project files with Claude's edit tools are blocked before approval, and a plan is not accepted if files changed some other way. Tool calls and shell writes to a run's records are held to the same gates from every session, not only the session that started the run. So a run you forgot blocks edits in that project until you type `/fikr:stop`, and the message says so.
- Claude cannot approve, resume or stop a run, or say that a change is yours. Only you can, by typing it.
- When you go step by step, the edit tools are blocked between two tasks, and nothing can be checked or committed until you type `/fikr:resume`.
- Tools of MCP servers meet the same gates as the shell and the edit tools. One that would change something outside the project, such as merging on GitHub or deploying, asks you first, and is refused where you would not see the question. The hook hears only the name of such a tool, so it judges by the words in it. Tools that drive a browser are not held back.
- Every run needs a pass from the reviewer, and from the CISO when the change is risky. Only they can record it, only when no task is open, only after writing down what proves each task or which attacks they tried, and what they could not check. The lead gives them the run folder and may not tell them what to find, at the start or later. In Claude Code, one that wants to end without a verdict is sent back once. Any code change or skipped task afterwards makes it out of date.
- A Lean spec you approved, its tests and the way they run cannot change without your approval.
- The reviewer, the CISO and the other read-only agents cannot use the edit tools on project files. If they change one through the shell, their verdict does not count, because the code is no longer the code that was checked. For the CISO, commands that name a target outside your machine are blocked. The hook cannot see inside a script the CISO writes; there it relies on its instructions.
- Pushing, merging, reverting, rebasing, hard resets, leaving the branch, direct commits, and pull requests or releases on GitHub and GitLab are blocked during a run.
- A commit holds only files that the approved plan names, that naturally come along with those, such as tests and lock files, or that have a reason in the report. In a new project, where nobody can name every file beforehand, only the often private kinds are stopped.
- A commit holds exactly the code that was checked. If one of your own git hooks changes it, it must be checked again before the run can finish.
- A plan says what its approach rests on. Research counts only when a script found every quote on its page, and, except at depth `quick`, when the skeptic judged every claim. Any change to it afterwards means that it must be checked again.
- A plan says how much data it is made for. The reviewer has to answer for added code whose cost grows faster than the data, and for files that usually change along and were left alone.
- During a build, a file that says that a tool writes it is not changed by hand, unless the plan names it.
- Commits that would put a secret in the history are refused: more than 55 formats of keys and tokens, private keys, passwords in code, settings and addresses, new `.env` files, credential files, databases and `node_modules`. See below.

### Secrets

Before each commit, a script reads every added line and the name of every new file, also in files that git calls binary although they hold text, such as UTF-16. It never prints the value, only where it is and what it looks like. Pictures, archives and programs are judged by name only.

- **Certain ones** cannot be committed at all: a live Stripe key, a GitHub token, a private key. Their format can be nothing else.
- **Likely ones** can turn out to be harmless: a password-like value, a test key, anything in a test file. The agent can clear one with a reason, Claude Code asks you first unless you turned its questions off, and the reviewer and the final report show it again.

If you have [gitleaks](https://github.com/gitleaks/gitleaks) 8.19 or later installed, Fikr uses it as well, with your project's own rules for it. If gitleaks is installed but fails or gives no readable answer, the commit is refused rather than falling back silently.

A secret without a known format, such as a password that is an ordinary word, can still slip through. And what was committed before Fikr came is not searched.

### When the CISO runs

The plan rates the change low or high risk and says why, and you approve that with the rest. Low is for wording, styling, documentation and internal refactoring. High brings the CISO in.

A low rating is checked. When the work is committed, the script reads every changed file and line:

- **Files.** Text, styles, images, translations and tests are harmless. Source code is read line by line. Any other kind of file, such as `firestore.rules`, `vercel.json` or a `Makefile`, calls him, because the script cannot judge it. So does source code that cannot be read as text.
- **Lines.** Comments, indentation and the text a page shows do not count. What is left calls him when it touches login, access, secrets, user input, routes, commands, files, databases, outside services, AI models, redirects, raw HTML, payments, personal data, or a safeguard such as a sanitizer or a blocklist.

It would rather call him too often than too rarely. Tried on 468 commits from five open-source web projects, it called him for 90% of those that mention security, for about 85% of features and refactorings, and for 20% of documentation and 14% of styling changes. It judges by patterns, so it can miss something: a low rating still needs your eye. The reviewer, Claude or you can also call him in at any time. Nobody can send him away without a new plan that you approve. `/fikr:security` always uses him.

How much of this the hook can enforce depends on the tool:

| | Claude Code, Codex, OpenCode, Grok in the terminal | Antigravity | Cursor, Grok desktop editor | Other tools |
| :- | :- | :- | :- | :- |
| Checks, review and security needed to commit and finish | Yes | Yes | Yes | Yes |
| Files changed before approval are caught | Yes | Yes | Yes | When the plan is submitted |
| Only you can approve | Yes | Yes | Yes | By instruction |
| Only the right agent can give a verdict, and in Claude Code only one that nobody steered | Yes, with OpenCode's agent inferred | Any separate agent | By instruction | By instruction |
| Pushes and risky git commands blocked | Yes | Yes | Yes | By instruction |
| Tools of MCP servers meet the same gates | Yes, in Claude Code | No | No | No |
| The run waits after each task when you go step by step | Yes | Yes | Yes | By instruction |
| The checks see no passwords and reach no git server | Yes | Yes | Yes | Yes |
| Changed checks, weakened tests, changed records and files outside the plan are caught | Yes | Yes | Yes | Yes |
| What cannot be undone | You are asked in Claude Code, refused in the others | Refused | Refused | By instruction |
| Quotes are looked up, and a plan says what it rests on | Yes | Yes | Yes | Yes |
| A plan is compared with the map, and says how much data it is made for | Yes | Yes | Yes | Yes |
| Files that a tool writes are not changed by hand | Yes | Yes | Yes | By instruction |
| The research agents have no files and no shell | Yes, but in Grok they can still read files | Yes | By instruction | By instruction |

The first row and the ones about changed checks, quotes and the map live in the script, so they hold wherever the commands run. When the hook is not running, for example because Codex has not been told to trust it, Fikr says so when it shows you the plan. In OpenCode the hook infers the calling agent from the latest message in that session; it stops mix-ups, but it is not an authenticated identity. Cursor does not reliably say which agent is calling, so its verdict restriction is only by instruction.

The hook decides within five seconds, and refuses during a run what it could not judge in that time. If it cannot start at all, for example because Node.js is missing or the computer is very slow, Claude Code lets the command through. An approval or a verdict then still fails, because the note of the hook is missing, once the hook was seen in that run. From version 2.1.295 on, `"onFailure": "block"` in `hooks/hooks.json` changes that. It is off, because it would then block every command in every project.

This guards against mistakes. It is not a security sandbox: shell commands are matched by pattern, so keep Claude Code's own permissions on. In Claude Code, the hook skips the permission prompt only for Fikr's own bookkeeping commands, for the checks you approved with the plan, and for searches and public pages of the research agents. Everything else follows your permission mode. For a build with few interruptions, use auto mode or "accept edits". In both, Claude Code still asks you what only you can decide.

The CISO tests your code and local copies of it, never deployed sites. It lowers risk; it cannot prove software unbreakable. For something that handles money or sensitive data, also get a professional penetration test before launch.

The quality of the plan, the code and the review still depends on the model. Read the diff before you merge, at least what stands under "Read these first".

### How good are the reviewer and the CISO?

Measure it. `evals/` holds 25 finished changes, each in two versions: one with a planted defect, such as a race between two payments or a file check that lets a request out of its folder, and one done right. In the planted version the tests of the project pass all the same. In the right one they would have caught the defect. A small program proves that each defect is real. In 17 easy cases the defect is in the change itself. In 8 hard ones it only shows in what the change did not touch, in a shop of some twenty files: a caller that was left behind, a promise in the documentation, a helper that means minutes and not seconds.

```
node evals/run.mjs                      what would run
node evals/run.mjs --go --only pages    one case, to try it
node evals/run.mjs --go --level hard    the hard ones, with Fikr and with plain Claude Code
node evals/run.mjs --go                 all of them
```

You see how many defects each found, how often it refused work that was right, and what it cost. It uses your account, 100 sessions for everything and 32 for the hard ones. The results, with every word of the judges, are kept in `evals/results/`. Run it after you change `agents/reviewer.md` or `agents/ciso.md`, or when a new model comes out. So few cases show large differences, not small ones, so the range is printed along with each number. And read why a judge refused work that was meant to be right: it may have found a real fault in the case.

Measured on 31 December 2026 with Fikr 0.8.0 and Claude Opus 5.6, one time each. Plain Claude Code found all 25 defects. Fikr found them too, but once its CISO ended without recording a verdict, which is why the hook now sends a judge back that does. Fikr refused 3 of the 25 right versions, plain Claude Code none. All three refusals pointed to real faults in the cases, among them a hole in a file check that lets a request reach a network share on Windows. A review by Fikr cost about 27 cents and took about a minute, against 14 cents and 17 seconds. So do not use Fikr because its reviewers would find more bugs than a plain review with the same plan in hand. What it adds is that the review always happens, on exactly the code that is committed, by an agent that nobody steers, and that you approved what was built. The reviewer looks for more since 0.9.0, which has not been measured yet.

The other numbers in this file were measured before, with scripts that are not in this folder.

### Before you leave it alone

Fikr is made for work that you supervise. To let it run while you are away, also:

1. Run your tool in a sandbox, a container or WSL2, with no way to a real system.
2. Protect the main branch on the server, and let the server run the checks again before a merge.
3. Measure the reviewer and the CISO on your kind of code, as above.

## Files it creates

Everything about a run is in `.fikr/runs/<run>/` in your project: `plan.md`, `notes.md`, `review.md`, `security.md`, `report.md`, `pull-request.md` and the logs. The report also says how long the run took and, in Claude Code, how many tokens each model used. Research is in `.fikr/research/`: `<name>.md`, and `<name>.checked.md` with every quote for you to read. The map is in `.fikr/map/`, and you can delete it at any time. Git ignores the folder. So that others can follow the work, each commit names its run, its task and the checks that passed, in lines such as `Fikr-Task: T2`. The only file outside your project is the key `.fikr-key` in your home folder. If a tool keeps Fikr from reading it, set `FIKR_KEY_DIR` to another folder outside the project.

## Change it to suit you

| To change | Edit |
| :- | :- |
| The stages, plan format and stop rules | `reference/pipeline.md` |
| What each job does differently | `skills/<job>/SKILL.md` |
| How research is done | `reference/research.md`, `agents/researcher.md` and `agents/skeptic.md` |
| How much each depth asks for, and how quotes are compared | `scripts/research.mjs` |
| Another place to search, such as an MCP server | The `tools:` line of `agents/researcher.md`: add `mcp__<server>__*`. The hook lets it look things up, and refuses to send a key or to change something |
| How the map ranks files, and how it is stored | `scripts/map.mjs`, and `scripts/mapText.mjs` for the wording |
| What the map reads in a language, and how it follows imports | `scripts/symbols.mjs` and `scripts/links.mjs` |
| What counts as work that grows too fast, and as a query in a loop | `scripts/cost.mjs` |
| What counts as hard to read | `scripts/readable.mjs` |
| What may change in a test during a refactor | `scripts/refactor.mjs` |
| How an agent works, or its model | `agents/<agent>.md` |
| What the CISO attacks, and what fails a run | `agents/ciso.md` |
| The code standards | `reference/standards.md`, and `scripts/standards.mjs`, `scripts/comments.mjs` and `scripts/lexer.mjs` for the checked part |
| What counts as sensitive | `scripts/risk.mjs` |
| Which mistakes are planted, and what a spec may not contain | `scripts/oracle.mjs` |
| Blocked commands | `scripts/gate.mjs` |
| Which files are read as text although git calls them binary | `scripts/diff.mjs` |
| Commands that cannot be undone | `scripts/danger.mjs` |
| What belongs to a check, and what counts as a weakened test | `scripts/integrity.mjs` |
| Which files a plan covers, and which kinds are often private | `scripts/scope.mjs` |
| How failures are read from the output of a tool | `scripts/failures.mjs` |
| What the clean copy for the checks holds | `scripts/copy.mjs` |
| Which variables a check sees, and which logins it does not | `scripts/contain.mjs` |
| Which tools of MCP servers change something | `scripts/mcp.mjs` |
| What the report names first, and the text for a pull request | `scripts/handover.mjs` |
| The planted defects | `evals/cases.mjs` |
| What counts as a secret | `scripts/secrets.mjs` |
| Retry limits, check detection | `scripts/fikr.mjs` |
| Support for a tool | `install.mjs`, and the top of `scripts/gate.mjs` |

After an edit, run `node --test` in this folder, and `npm install` once and then `npm run lint`. The workflow in `.github/` does both on GitHub, on Windows, macOS and Linux, and also what your computer may skip: Lean, gitleaks, and the gates inside the real Claude Code with a stand-in for the model. Then run `/reload-plugins` in Claude Code, and `node install.mjs` for the other tools.
