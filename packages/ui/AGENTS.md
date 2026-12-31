# @kit/ui

<!-- pressedmail-test-runner-policy -->

Tests, the release matrix, Docker jobs and heavy website/plugin builds all run on
this host, one heavy job at a time
([host budget](../../docs/operations/PRESSEDMAIL-TEST-VM.md#host-budget)). The test
VMs were removed on 2026-12-07.

- Import as `@kit/ui/<name>`. Only the subpaths in `package.json` `exports` resolve. Some files under `src/makerkit` (dropzone) are not exported.
- `@kit/ui/plugin` is the PressedMail plugin's component set. Add plugin-only components there, not to the web exports.
- `packages/ui/dist` is committed `.d.ts` and CSS output for the design-sync tooling (`.design-sync/NOTES.md`). No app build reads it. Restore it from git rather than regenerating it unless `@kit/ui` source changed.
- Merge classes with `cn` from `@kit/ui/utils`. Use semantic Tailwind 4 tokens (`bg-background`, `text-muted-foreground`, `border-border`), not hardcoded light-only colours.
- Forms: React Hook Form with a Zod resolver and no redundant `useForm` generics, `useWatch()` over `watch()`, errors via `FormMessage`, and feedback via `toast` from `@kit/ui/sonner`.
- Icons from `lucide-react`. Icon-only controls need accessible names, and focus states must stay visible.
- Keep product logic in the owning app, not in shared components.
