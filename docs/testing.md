# Testing

`npm test` runs the engine unit tests in `tests/run.ts` — the pure logic
that can be verified without a camera:

- Homography math (4-point mapping, inverse, and degenerate corner
  sets failing cleanly instead of producing NaN matrices)
- Touch state machine: a tap fires once, hover never fires, sliders
  track, holds release
- Layout validation (allowlisted actions, duplicate ids, degenerate
  or off-sheet control boxes) and label binding
- Sheet-drift monitor: ZNCC profile correlation and synthetic-frame
  checks (unmoved sheet stays quiet, shifted sheet warns,
  low-contrast reference never warns)

Camera, hand-tracking and VLM labelling are verified manually with the
demo desk (Play -> "Use the demo desk").
