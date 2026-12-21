// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

import { expect, test } from "vitest";

test("a deliberate fault, to prove the test runs fail", () => {
  expect(1).toBe(2);
});
