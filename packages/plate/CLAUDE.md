
<!-- pressedmail-test-runner-policy -->

Tests, the release matrix, Docker jobs and heavy website/plugin builds all run on
this host, one heavy job at a time
([host budget](../../docs/operations/PRESSEDMAIL-TEST-VM.md#host-budget)). The test
VMs were removed on 2026-12-07.

@AGENTS.md

Follow the imported scoped guide and the current user task. Do not run broad tests, release gates, repository-wide cleanup, or unrelated work unless explicitly requested.
