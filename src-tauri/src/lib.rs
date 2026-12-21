// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

/// Starts the app and opens its window.
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("the app could not start");
}
