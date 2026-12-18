# Testing

`npm test` runs the engine unit tests in `tests/run.ts` — the pure logic
that can be verified without a camera:

- Homography math (4-point mapping and inverse)
- Touch state machine: a tap fires once, hover never fires, sliders
  track, holds release
- Layout validation and label binding

Camera, hand-tracking and VLM labelling are verified manually with the
demo desk (Play -> "Use the demo desk").
