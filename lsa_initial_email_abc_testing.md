# LSA Initial Email A/B/C Testing

## Objective

Introduce a three-variant experiment for the existing \~850 LSA leads.
Test different **initial email** templates while preserving the current
sending infrastructure and follow-up workflow.

## Variants

-   **A --- Existing:** Preserve the currently active production
    template exactly.
-   **B --- After-hours angle:** Subject: `Your 2:00 am LSA Messages`.
    Focus on missed after-hours messages and faster responses.
-   **C --- Cost-of-missed-leads angle:** Subject:
    `You paid for that lead`. Focus on the cost of paying for leads that
    go unanswered.

Use the supplied Version B and C copy as the source templates. Gemini
may personalize names/company details, but must preserve each variant's
core message, value proposition, and CTA.

## Eligibility and assignment

-   Include only LSA leads that have **not successfully received an
    initial email**.
-   Exclude leads whose initial email is already sent, queued, or
    currently processing. Reassess queued/processing leads after they
    are safely released.
-   Randomly shuffle eligible leads and distribute as evenly as possible
    across A, B, and C.
-   Persist each lead's assignment; never reassign it on retries,
    restarts, or repeated assignment runs.
-   Create assignments once per experiment and protect against duplicate
    assignment/queue creation.
-   Leads already contacted remain unchanged and continue their existing
    workflow.

## Generation and sending

1.  Retrieve the lead's persisted variant assignment.
2.  Load that variant's template/version.
3.  Pass the selected template and lead data to Gemini for initial-email
    generation.
4.  Store the generated subject/body and experiment, variant, and
    template-version identifiers.
5.  Send through the existing email-sending pipeline and account
    allocation.
6.  On generation or sending failure, retry using the same assignment.

**Scope boundary:** A/B/C applies only to the initial email. Do not
change follow-up templates, prompts, timing, or logic. Follow-ups
continue through the existing workflow.

## Data to store

Reuse existing email/lead records where possible. Add the minimum
required fields or tables for: - **Experiment:** ID, name, lead type
(`LSA`), scope (`initial`), status, creation/start timestamps. -
**Variant:** ID, experiment ID, name (`A`/`B`/`C`), template ID/version,
allocation percentage. - **Assignment:** experiment ID, lead ID, variant
ID, assignment timestamp, generation/sending status, initial-send
timestamp.

Add a unique constraint on `(experiment_id, lead_id)`. Store experiment
ID, variant ID, and template version on each generated initial-email
record. Keep an immutable snapshot/version of each template used by the
experiment.

## Experiment reporting

Track by variant: - Assigned leads - Emails generated and sent -
Delivery failures and bounces - Unique replies - Positive replies -
Bookings

Primary comparison: positive reply rate. Also report reply rate and
booking rate. Calculate rates using delivered initial emails as the
denominator where delivery data is available. Attribute later
replies/bookings to the original initial-email variant. Do not treat
SMTP/API acceptance as proof of inbox placement.

## UI / controls

Provide a simple experiment view showing variant templates, assignment
counts, send progress, and performance. Support
draft/active/paused/completed states. Starting an experiment requires
confirmation. Pausing stops new experiment sends; it must not disrupt
unrelated queued mail or existing follow-ups.

## Safeguards

-   Do not modify existing leads' contact history or current follow-up
    sequences.
-   Do not change sending accounts, sending limits, schedules, or retry
    policies as part of this feature.
-   Ensure assignment and queue operations are idempotent.
-   Preserve existing email records and auditability.
-   Test mixed lead states, duplicate runs, concurrent workers, Gemini
    failures, send failures, and application restarts.

## Implementation order

1.  Inspect current lead statuses, initial-email queue, Gemini
    prompt/template handling, and email records.
2.  Add experiment/variant/assignment persistence and eligibility query.
3.  Register immutable A/B/C template versions.
4.  Implement balanced random assignment.
5.  Integrate variant selection into initial-email generation only.
6.  Verify existing sender and follow-up workflows are unchanged.
7.  Add basic experiment reporting and controls.

## Acceptance criteria

-   Only eligible, unsent LSA leads are assigned.
-   Eligible leads are distributed as evenly as possible across A/B/C.
-   Each lead retains one variant for the experiment.
-   Gemini uses the assigned template for the initial email.
-   Retries never change a lead's variant.
-   Existing follow-ups and sending infrastructure remain unchanged.
-   Variant-level results can be reported accurately.
