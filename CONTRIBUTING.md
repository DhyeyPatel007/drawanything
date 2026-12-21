# Contributing to DrawAnything

- Run `npm test` (engine unit tests: homography, touch state machine,
  layout validation, label binding, sheet drift, landing desk state) and `npm run build` before a PR.
- Geometry always comes from on-device CV, never from the vision model;
  the model only labels numbered regions.
- Nothing network/VLM/OCR may block the camera frame path.
