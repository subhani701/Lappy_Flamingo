
# PLAN.md

# Voltus Freight – Production Roadmap

### Source of Truth

This project **must** follow the official Voltus Freight Engineering Design Document.

Whenever this plan conflicts with an implementation idea, **the Design Document wins.**

---

# Mission

Build a **portal-agnostic RPA platform**, not an Enquiry automation.

The Enquiry form is **only the proving ground**.

The end product must onboard any login-gated portal with minimal human effort while remaining deterministic, auditable and safe.

The architecture consists of exactly three planes:

```
Design-Time Agent
        ↓
Run-Time Monitor
        ↓
AI Self-Healing
```

No shortcuts.

No portal-specific hacks.

No hardcoded Voltus logic.

---

# Non-Negotiable Principles

## 1. Generic First

Never implement code specifically for CALOGI, Danata, Voltus Enquiry, or any single portal.

Everything must work through generic widget recognition, semantic reasoning, and recipes.

If a feature only works because of a portal-specific selector, stop and redesign it.

---

## 2. Deterministic Runtime

Runtime must never depend on an LLM.

Runtime loads a recipe.

Runtime executes deterministic code.

AI is only allowed during:

* Design Time
* Self Healing

Never inside normal booking execution.

---

## 3. Recipe is the Contract

Everything revolves around the recipe.

Nothing should bypass it.

```
Capture

↓

Unified Form Model

↓

Recipe Compiler

↓

Recipe

↓

Runtime
```

The runtime must never consume raw capture output.

---

## 4. Human Safety

Never automatically submit uncertain actions.

Submit is forever non-idempotent.

If uncertainty exists,

STOP.

Do not guess.

---

# Current Project Status

The following systems are considered COMPLETE unless bugs are found.

## Completed

* CDP exploration
* Accessibility snapshot
* Widget exploration
* Dependency discovery
* Conditional discovery
* Async dropdown learning
* Dynamic widget learning
* Positive success detection
* Runtime execution
* Recipe schema
* Mock portal
* Dry-run pipeline
* Idempotency model

These should now be stabilized instead of rewritten.

---

# Current Priority

The remaining work is to transform the research prototype into a production platform.

Do not continue adding exploration features unless they unblock production architecture.

---

# Phase 1 – Stabilize Design-Time

Goal:

Produce a stable, deterministic representation of every form.

---

## Step 1.1

Separate the explorer from recipe generation.

Instead of

```
Explorer

↓

Recipe
```

build

```
Explorer

↓

Unified Form Model

↓

Recipe Compiler

↓

Recipe
```

Explorer discovers.

Compiler decides.

Never merge these responsibilities.

---

## Step 1.2

Finalize Unified Form Model.

It must represent:

Controls

Widget type

Dependencies

Visibility rules

Required rules

Validation

Activation edges

Repeat groups

File uploads

Layout sections

Dialogs

Tabs

Accordions

Wizards

Table rows

Semantic labels

Confidence

Evidence

This becomes the canonical artifact.

Recipes are compiled from it.

---

## Step 1.3

Finish Widget Recognition

Support every generic widget family.

Examples include:

Text Input

Textarea

Checkbox

Radio

Switch

Native Select

Searchable Dropdown

Async Search

Autocomplete

Date Picker

Time Picker

DateTime Picker

Upload

Editable Table

Grid

Wizard

Tabs

Accordion

Chip Selector

Token Input

Tree

Cascading Dropdown

Multi Select

Tag Input

Repeat Group

Portal Popup

Dialog

Popover

Combobox

Virtual List

No portal-specific code.

Recognition must rely on behavior and semantics.

---

## Step 1.4

Repeat Groups

Support:

Cargo tables

Dynamic rows

Nested groups

Add Row

Delete Row

Option groups

Sub tables

Collection binding

Recipes must support iteration.

---

## Step 1.5

Uploads

Uploads become first-class actions.

Capture:

Accepted types

Multiple files

Validation

Preview

Progress

Compiler emits upload steps.

---

## Step 1.6

Date Components

Correctly classify:

Calendar

Inline calendar

Masked input

Native picker

Time picker

DateTime

Range picker

Never classify date pickers as comboboxes.

---

# Phase 2 – Recipe Compiler

Goal:

Compile deterministic recipes from the Unified Form Model.

The compiler owns:

Locator selection

Fallback ordering

Widget contract

Dependencies

Execution order

Validation

Success checks

Binding

Never let exploration directly write recipes.

---

# Phase 3 – Runtime Monitor

Runtime remains deterministic.

Responsibilities:

Load recipe

Resolve locators

Execute

Log

Detect

Return result

No AI.

Add:

Execution timeline

Replay log

Screenshots

Metrics

Structured failure objects

---

# Phase 4 – Success Detection

Success is NOT

"No exception"

Success requires all configured checks.

Support:

Regex

Text markers

Element presence

Business validation

Negative markers

Custom validators

Portal-specific confirmation extraction must remain configuration only.

---

# Phase 5 – Self-Healing

Implement the complete healing pipeline from the design document.

```
Failure

↓

Classifier

↓

Locator issue?

↓

Snapshot

↓

Claude

↓

Candidate patch

↓

Confidence

↓

Idempotency gate

↓

Retry

↓

Proposal

↓

Approval Queue
```

Never modify recipes automatically.

Always create proposals.

Implement:

Retry budget

Circuit breaker

Confidence threshold

Healing cache

Structured diagnostics

Portal health metrics

---

# Phase 6 – Approval Queue

Every heal becomes:

Proposal

Review

Approve

Reject

Diff

Version

Audit

Recipe history must remain immutable.

---

# Phase 7 – Production Safety

Implement every missing safety feature.

HAR fixtures

Replay fixtures

Mock portal

Dry-run

Shadow mode

Rate limiting

Kill switch

Portal health

Rollback

Cancel/amend documentation

Operator approval

Canary jobs

Production metrics

---

# Phase 8 – Operations

Implement dashboards.

Portal Status

Recipe Version

Last Successful Run

Failure Rate

Heal Frequency

Average Runtime

Average Retries

Pending Reviews

Portal Drift

Confidence Trends

---

# Phase 9 – Testing

Every feature requires tests.

Unit

Integration

Mock Portal

HAR Replay

Dry Run

Live Verification

Regression

Mutation

Failure Injection

Healing Simulation

No feature is complete without tests.

---

# Architecture Rules

Never:

* hardcode selectors
* hardcode labels
* special-case Voltus
* special-case CALOGI
* special-case Danata
* bypass recipes
* bypass compiler
* bypass UFM
* call Claude during runtime
* silently heal submit actions

Always:

* fail loudly
* produce evidence
* log everything
* preserve determinism
* preserve auditability

---

# Commit Rules

One architectural change per commit.

Each commit must:

Explain why.

Explain what changed.

Explain why it is generic.

Explain why it is deterministic.

Explain tests performed.

Never mix unrelated architectural work.

---

# Definition of Done

A phase is complete only if:

* Implementation complete
* Tests green
* Mock portal passes
* Dry run passes
* Documentation updated
* No regressions
* Human review complete

Otherwise it is not complete.

---

# Final Goal

The final system should onboard a completely unseen portal using:

Developer login

↓

CDP exploration

↓

Unified Form Model

↓

Recipe Compiler

↓

Human Review

↓

Recipe Store

↓

Deterministic Runtime

↓

Positive Success Detection

↓

AI Self Healing

↓

Approval Queue

↓

Production Deployment

without introducing portal-specific code.

This is the finish line.

Every implementation decision must move the project toward this architecture.
