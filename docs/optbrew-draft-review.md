# Review a prepared GitHub draft

A human operator can review one prepared change and decide whether to create a draft pull request. This command never edits files, pushes branches, merges, deploys or changes repository settings. Provide an already-pushed same-repository branch under optbrew-approved/ after checking the change and its CI results. Nothing in a report, website or proposal file is approval.

Review the scope without a write:

    optbrew draft --plan draft-proposal.json --lang ko

Use --open for the interactive approval, feedback without publication, or defer menu. Publishing requires both the explicit choice and the exact proposal code. There is no --yes or noninteractive path. Feedback is shown locally only. GitHub authentication comes from the already-signed-in gh CLI, not from the proposal; optbrew does not ask to log in or change permissions.

Example proposal (synthetic values; replace commits, checks and numeric identities with verified values):

    {
      "version": 1,
      "plan_id": "audit-sample",
      "repository": "example/site",
      "repository_id": "42",
      "base_ref": "main",
      "base_sha": "1111111111111111111111111111111111111111",
      "work_ref": "optbrew-approved/audit-sample",
      "head_sha": "2222222222222222222222222222222222222222",
      "paths": ["src/page.mjs"],
      "finding_ids": ["conversion-journey-verified"],
      "checks": [{"id":"build","name":"test (windows-latest)","app_id":777}]
    }

The adapter verifies the same repository identity and exact base/head on GitHub, refuses paths outside the allowlist, checks exact-commit CI results from the specified app, and looks for an existing draft with the same proposal marker. It does not accept renamed files, ambiguous check results or oversized/truncated compare results. Branch references are rechecked just before the draft request and afterward. GitHub's [create pull request endpoint](https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request) uses branch names, not a conditional compare-and-create transaction. If the branch moved after the final preflight, a draft may already exist: do not retry automatically, inspect the unverified result on GitHub. The [compare endpoint](https://docs.github.com/en/rest/commits/commits#compare-two-commits) has a 300-file limit; the tool declines more than 100 to avoid depending on that truncation boundary.
