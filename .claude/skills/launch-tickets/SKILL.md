---
name: launch-tickets
description: Implements several Jira tickets in parallel, one subagent, worktree and local branch per ticket. Usage - /launch-tickets SCRUM-18 SCRUM-20
argument-hint: <ticket keys, e.g. SCRUM-18 SCRUM-20>
disable-model-invocation: true
---

Implement the given Jira tickets in parallel: one **implementer** subagent per
ticket, each in its own worktree and on its own branch, because each ticket
becomes its own PR. The run ends with local branches for me to review; pushing,
opening PRs and changing Jira happen later, when I ask.

Invoking this skill is my explicit request to spawn these subagents.

Jira conventions are in `docs/agents/issue-tracker.md`. If I give no ticket
keys, list the To Do tickets that have no open blocker and ask me which to launch.

## 1. Pick the frontier

Read every ticket with `getJiraIssue`, including its description, status and
issue links, and its comments with `listJiraIssueComments`. Sort each one:

- **Launch**: To Do or In Progress, every "is blocked by" ticket is Done, and
  the description is concrete enough to verify when it is finished.
- **Hold**, with the reason:
  - it has a blocker that is not Done, even if that blocker is in this batch:
    its code must reach `master` first;
  - it asks for an OpenSpec proposal and has no active change in
    `openspec/changes/`: point me to `/openspec-propose-from-jira`;
  - it leaves a decision open that changes what gets built: quote it;
  - a branch or worktree for it already exists: show it to me.

Then compare the tickets to launch by the files they will touch:

- Different parts of the same file: launch both and mention the likely conflict.
- The same function, or a new SQL migration in both (they would take the same
  number and share the dev database): launch one and hold the other.

Done when every ticket I gave is marked launch or hold with a reason. Show me
that table and continue with the tickets to launch. If there are none, stop.

## 2. Check the base

Run `git fetch origin` and `git status -sb`. Worktrees start from
`origin/master`, so tell me about uncommitted changes or unpushed commits: the
implementers will not see them. Stop and ask only if a ticket depends on them.

## 3. Launch the implementers

In a single message, call the Agent tool once per ticket with
`subagent_type: "general-purpose"`, `isolation: "worktree"` and a prompt made
from the template below. Fill in every `<placeholder>`; `<slug>` is a short
kebab-case English summary of the ticket.

```
Implement Jira ticket <KEY> ("<title>") of the TripMind repo, on your own.
You are in a dedicated git worktree. Make every change inside it; the main
checkout at <main checkout path> is read-only for you.

Setup:
1. Check that `git rev-parse --show-toplevel` is not the main checkout. If it
   is, stop and report it.
2. `git fetch origin && git switch -c feat/<key-lowercase>-<slug> origin/master`
3. Copy `backend/.env` and `frontend/.env` from the main checkout to the same
   paths here with `cp`, and treat them as opaque: `cp` is the only command that
   touches them. Listing just the variable names leaks secrets too, because the
   file has bare values on lines without `=`. For names, read `.env.example`.
   `.env.production` stays out of the worktree.
4. Run `npm ci` in `backend/`, in `frontend/`, or both, depending on what the
   ticket touches.

Work:
- Read the ticket and its comments through the Atlassian MCP (project SCRUM,
  site fderuf.atlassian.net), then AGENTS.md, GLOSSARY.md, the ADRs in
  docs/adr/ if any, and the specs in openspec/specs/ for the area. The
  ticket's decisions are settled; its acceptance criteria are your definition
  of done.
- Call the Skill tool with "mattpocock-skills:tdd" and build in vertical
  slices. Nobody can confirm the seams with you: use the ones the ticket names
  or, failing that, the highest existing public interface, and list them in
  your report.
- Stay within the ticket. Report other problems you find instead of fixing them.
- Overlap with tickets running in parallel: <files and tickets, or "none">.
  Keep your edits there small.

Checks:
- Run the test files you add or affect, one file at a time, plus the type
  check, lint and build that exist for each layer you touched. Leave the full
  backend suite to the launcher: its history tests use fixed user ids on the
  shared dev database, so two suites running at once break each other.
- Before finishing, go through the acceptance criteria one by one.

Finish:
- Commit on your branch, staging files by name, with `type: short summary`
  messages<attribution lines, if the session defines them>. Keep the work
  local: no push, no PR, no Jira changes.
- If a decision is missing or you are blocked, commit what works, stop and say
  exactly what you need.
- Report: worktree path, branch, commits, each acceptance criterion as met or
  not met with its evidence, seams tested, checks run with their result,
  anything left undone, and other problems found.
```

Tell me which implementers are running, then end your turn. Their completion
notifications bring you back.

## 4. Verify each branch

When all the implementers have finished, take the worktrees **one at a time**,
never in parallel, and in each one:

- confirm that `git status --short` is clean and that
  `git log --oneline origin/master..HEAD` has only that ticket's commits;
- read the diff against the acceptance criteria;
- run the full test suite of each layer it touched, plus the backend type check
  or the frontend lint and build.

If something fails, send the output to that ticket's implementer with
`SendMessage` and verify again after its fix. After two failed rounds, report
the failure as it is.

If two branches touch the same file, test whether they merge with
`git merge-tree --write-tree <branch-a> <branch-b>`, which changes nothing.

Done when every launched ticket has a verified result or a reported failure.

## 5. Report

For each ticket: branch, worktree path, what changed in one or two lines,
unmet criteria, and test results. Then add:

- the tickets on hold, and what unblocks each one;
- conflicts between branches, and the merge order you suggest;
- decisions you need from me, and other problems found.

Keep the worktrees until I have reviewed the branches. When I ask for the PRs,
open one draft PR per ticket and take the key from this run: `/create-pr` reads
the key from the latest OpenSpec change, which is the wrong ticket here.

In each PR (title, body, branch and commits) write only the key of its own
ticket, and describe related work in words ("a separate ticket"). Jira links the
PR to every key it finds, and an automation moves all linked tickets to In
Review. After opening the PRs, check in Jira that only their tickets moved.
