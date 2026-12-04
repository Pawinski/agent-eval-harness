import { describe, it, expect } from "vitest";
import { checkPullRequestDescription } from "../pullRequestDescriptionCheck.js";

const validBody = [
  "**TL;DR:** Adds a thing.",
  "",
  "Filed by: SagayaBot, via LinusBot, Mon 2 Nov 2026 9:30 AM ET, while testing.",
  "",
  "## Why",
  "It fixes a real problem.",
  "",
  "## What changed",
  "- a file",
  "",
  "## Deleted / simplified",
  "Nothing deleted: the change only adds a required heading check.",
  "",
  "## Proof",
  "`UI: none — docs only`",
  "",
  "## Risk and veto",
  "- Secret scan: 0 hits",
  "",
  "## Cost",
  "| Tokens | 1k | 1k |",
  "| Usage cost ($) | 0.10 | 0.10 |",
  "| Financial impact ($) | 0, docs only | n/a until known |",
].join("\n");

describe("checkPullRequestDescription", () => {
  it("passes a complete description", () => {
    expect(checkPullRequestDescription(validBody)).toEqual([]);
  });
  it("fails when a heading is missing", () => {
    const problems = checkPullRequestDescription(validBody.replace("## Proof\n", ""));
    expect(problems).toContain("Missing heading: ## Proof");
  });
  it("fails when the Deleted / simplified heading is missing", () => {
    const problems = checkPullRequestDescription(
      validBody.replace("## Deleted / simplified\nNothing deleted: the change only adds a required heading check.\n\n", ""),
    );
    expect(problems).toContain("Missing heading: ## Deleted / simplified");
  });
  it("fails when headings are out of order", () => {
    const swapped = validBody.replace("## What changed", "## TEMP").replace("## Why", "## What changed").replace("## TEMP", "## Why");
    expect(checkPullRequestDescription(swapped).some((problem) => problem.startsWith("Heading out of order"))).toBe(true);
  });
  it("fails when Deleted / simplified is after Proof", () => {
    const moved = validBody
      .replace("## Deleted / simplified\nNothing deleted: the change only adds a required heading check.\n\n", "")
      .replace("## Proof\n", "## Proof\n\n## Deleted / simplified\nNothing deleted: the change only adds a required heading check.\n");
    expect(checkPullRequestDescription(moved).some((problem) => problem.startsWith("Heading out of order"))).toBe(true);
  });
  it("fails when the Why section is empty", () => {
    const problems = checkPullRequestDescription(validBody.replace("It fixes a real problem.", ""));
    expect(problems).toContain("The Why section is empty.");
  });
  it("fails when the Deleted / simplified section is empty", () => {
    const problems = checkPullRequestDescription(
      validBody.replace("Nothing deleted: the change only adds a required heading check.", ""),
    );
    expect(problems).toContain("The Deleted / simplified section is empty.");
  });
  it("fails on a bare none in Deleted / simplified", () => {
    const problems = checkPullRequestDescription(
      validBody.replace("Nothing deleted: the change only adds a required heading check.", "none"),
    );
    expect(problems).toContain('The Deleted / simplified section is a bare "none".');
  });
  it("fails on a bulleted bare none in Deleted / simplified", () => {
    const problems = checkPullRequestDescription(
      validBody.replace("Nothing deleted: the change only adds a required heading check.", "- none"),
    );
    expect(problems).toContain('The Deleted / simplified section is a bare "none".');
  });
  it("passes a valid Nothing deleted reason", () => {
    expect(checkPullRequestDescription(validBody)).toEqual([]);
  });
  it("fails when Nothing deleted has no reason", () => {
    const problems = checkPullRequestDescription(
      validBody.replace("Nothing deleted: the change only adds a required heading check.", "Nothing deleted:"),
    );
    expect(problems).toContain('The Deleted / simplified section needs a reason after "Nothing deleted:".');
  });
  it("fails on a bare UI: none", () => {
    const problems = checkPullRequestDescription(validBody.replace("`UI: none — docs only`", "UI: none"));
    expect(problems.some((problem) => problem.includes("needs a reason"))).toBe(true);
  });
  it("passes UI: none with a reason", () => {
    expect(checkPullRequestDescription(validBody.replace("`UI: none — docs only`", "UI: none — reason"))).toEqual([]);
  });
  it("fails when the Usage cost row is missing", () => {
    const problems = checkPullRequestDescription(validBody.replace("| Usage cost ($) | 0.10 | 0.10 |\n", ""));
    expect(problems).toContain("The Cost table is missing the Usage cost ($) row.");
  });
  it("fails when the Financial impact row is missing", () => {
    const problems = checkPullRequestDescription(validBody.replace("\n| Financial impact ($) | 0, docs only | n/a until known |", ""));
    expect(problems).toContain("The Cost table is missing the Financial impact ($) row.");
  });
  it("fails on a placeholder left in the Why section", () => {
    const problems = checkPullRequestDescription(validBody.replace("It fixes a real problem.", "<The user or product problem this solves.>"));
    expect(problems.some((problem) => problem.startsWith("Unfilled <...> placeholder"))).toBe(true);
  });
  it("fails on a placeholder left in a Cost row", () => {
    const problems = checkPullRequestDescription(validBody.replace("| Tokens | 1k | 1k |", "| Tokens | <range> | <measured> |"));
    expect(problems.some((problem) => problem.startsWith("Unfilled <...> placeholder"))).toBe(true);
  });
  it("passes rate pending in the Usage cost row", () => {
    const body = validBody.replace("| Usage cost ($) | 0.10 | 0.10 |", "| Usage cost ($) | rate pending: about 10k tokens | rate pending: about 12k tokens |");
    expect(checkPullRequestDescription(body)).toEqual([]);
  });
  it("fails on a bare n/a dollar row", () => {
    const body = validBody.replace("| Financial impact ($) | 0, docs only | n/a until known |", "| Financial impact ($) | n/a | n/a |");
    expect(checkPullRequestDescription(body).some((problem) => problem.includes("bare"))).toBe(true);
  });
  it("passes n/a with a reason in a dollar row", () => {
    const body = validBody.replace("| Financial impact ($) | 0, docs only | n/a until known |", "| Financial impact ($) | n/a: process change | n/a: process change |");
    expect(checkPullRequestDescription(body)).toEqual([]);
  });
  it("ignores HTML in system-appended footer after CURSOR_AGENT_PR_BODY_END marker", () => {
    const bodyWithFooter = validBody + "\n<!-- CURSOR_AGENT_PR_BODY_END -->\n<div><a href=\"https://example.com\"><img src=\"test.png\"></a></div>";
    expect(checkPullRequestDescription(bodyWithFooter)).toEqual([]);
  });
  it("still catches placeholders before CURSOR_AGENT_PR_BODY_END marker", () => {
    const bodyWithPlaceholder = validBody.replace("It fixes a real problem.", "<placeholder>") + "\n<!-- CURSOR_AGENT_PR_BODY_END -->\n<div></div>";
    expect(checkPullRequestDescription(bodyWithPlaceholder).some((problem) => problem.includes("Unfilled"))).toBe(true);
  });
});
