// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

import { useEffect, useState } from "react";
import { EngineNotice, type EngineStatus, watchEngine } from "./engine";

export function App() {
  const [engine, setEngine] = useState<EngineStatus | null>(null);

  useEffect(() => {
    let gone = false;
    void watchEngine({ show: setEngine, stopped: () => gone });
    return () => {
      gone = true;
    };
  }, []);

  return (
    // The state is carried on the screen so that the UI tests of the real
    // app can read it. It is not shown.
    <main data-engine={engine?.state ?? "unknown"}>
      <p>
        {__PRODUCT_NAME__} {__PRODUCT_VERSION__}
      </p>
      <EngineNotice status={engine} />
    </main>
  );
}
