# Issue tracker: Jira

Issues and specs for this repo live in Jira, project `SCRUM` on `fderuf.atlassian.net`.
Use the Atlassian MCP tools (`mcp__atlassian__*`) for every operation; never the `gh` issue commands.
If the Atlassian MCP is not connected, stop and tell the user.

## Conventions

- **Create an issue**: `createJiraIssue` in project `SCRUM`.
- **Read an issue**: `getJiraIssue` with the key (e.g. `SCRUM-13`), plus `listJiraIssueComments` for comments.
- **List issues**: `searchJiraIssuesUsingJql`, e.g. `project = SCRUM AND statusCategory != Done AND labels = needs-triage`.
- **Sub-issue of a parent**: create it with the parent's key as its parent (sub-task or child of an epic).
- **Comment**: `addOrEditJiraIssueComment`.
- **Apply / remove labels**: `editJiraIssue` on the `labels` field. Jira creates a label on first use.
- **Change status**: `transitionJiraIssue`. Workflow: To Do → In Progress → In Review → Done.
- **Close**: transition to Done, with a comment explaining why when it is not completed work.

## Link to OpenSpec

Each OpenSpec change records its ticket in the first line of `proposal.md` as `Jira: <KEY>`.
The project skills `/openspec-propose-from-jira`, `/create-pr` and `/archive-change-and-close-jira` rely on it.

## Pull requests as a triage surface

**PRs as a request surface: no.** Pull requests live on GitHub and are not triaged in Jira.

## When a skill says "publish to the issue tracker"

Create a Jira issue in project `SCRUM`.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`.

- **Map**: one issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body.
- **Child ticket**: a sub-task (or child) of the map, labelled `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`).
- **Blocking**: a Jira "is blocked by" issue link (find the operation with `discover`, e.g. "create issue link"). A ticket is unblocked when every blocker is Done.
- **Frontier query**: JQL for the map's open children, dropping any with an open blocker or an assignee; first in map order wins.
- **Claim**: assign the ticket to the current user (`editJiraIssue`, assignee), as the session's first write.
- **Resolve**: comment the answer, transition to Done, then append a context pointer (gist + link) to the map's Decisions-so-far.
