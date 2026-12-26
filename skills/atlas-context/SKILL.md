---
name: atlas-context
description: >
  Says what the context window is being spent on, and what to do about it: measures what
  every session loads before the first word (skills, agents, MCP tools, rules, hook output),
  counts what this session has put in since (tool results, repeats, failures, injected text)
  and gives advice only where a number carries it; says when to compact and what to write
  down first. Use for "atlas context", "what is eating my context", "what is this session
  costing", "audit my setup", "should I compact", "the session feels slow" — in any language.
---

The window is a budget that is spent whether or not anyone looks. Three questions, one file
each.

## What to read

Everything below lives in the `context/` folder beside this file.

"what is eating my context", "audit", "how much does my setup cost", "too many skills",
"which MCP servers are heavy" → `audit.md`: what is loaded before the first word
"what is this session costing", "why is it heavy", "what should I change", "is it worth
turning a dial on" → `session.md`: what the work has put in since, and advice by the number
"should I compact", "long session", "running out of context", "it is getting slow",
"before I start the next thing" → `compact.md`

`atlas context` with nothing after it: `session.md`, then one line saying the audit of the
setup is the other half and is run on request, because it reads many files.

## One rule for the numbers

A number is measured or it is labelled an estimate, with how it was reached. No precision
that the method does not have: a count from a real tokenizer is a count; characters
divided by four is "about". Advice follows a number or is not given.

## With the dials

`low` and `high` set how every answer is written until changed; for one answer at another
size the person says so in the request ("short version", "the exhaustive answer") and needs
no command. `silent` wins over everything here: with it on, the table or the counts are
given and nothing around them.

## Form

The active compression level governs the prose. It never overrides the table in
`audit.md`, the counts in `session.md` or the checklist in `compact.md`.
