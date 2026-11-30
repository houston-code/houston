# GitHub Action

Back to the [README](../README.md).

Houston also runs in GitHub Actions, on your own runners with your own model API key and
no hosted service: the [Houston action](../action/README.md) downloads the standalone CLI,
verifies it against the signed `SHA256SUMS` (see [Verifying downloads](verifying-downloads.md#verifying-downloads)),
and runs it in the job. It has five modes:

- **respond:** answers an `@houston` mention on an issue or pull request, from someone
  with write access, in a reply.
- **review:** posts one review on each same-repository pull request, from Houston's
  multi-agent `review_changes`, with each finding on a diff line as an inline comment.
- **fix-ci:** when a workflow run fails, fixes the cause in a sandbox, pushes the fix to a
  new `houston/` branch, and opens a pull request. It never pushes to the failed branch or
  the default branch.
- **implement:** makes the change an issue asks for (or a scheduled or manual run's
  prompt) in a sandbox, pushes it to a new branch, and opens a pull request. A workflow
  opts in to it by setting `mode: implement`.
- **task:** works on a scheduled or manual run's prompt read-only and writes its report
  to the job summary.

```yaml
- uses: houston-code/houston/action@<commit SHA> # v0.10.0
  with:
    mode: review
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Issue, comment, and pull request text and CI logs are treated as untrusted: they never
reach a shell, and Houston reads them through its fenced GitHub tools. The model gets only
read access to GitHub and no web access; the action itself does the posting and pushing.
Example workflows with least-privilege `permissions:` are in
[action/examples](../action/examples/), and [action/README.md](../action/README.md) lists every
input and the security model.
