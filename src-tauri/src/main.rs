//! Binary entrypoint for the mofi macOS launcher application.
//!
//! All application setup, Tauri command handlers, and core logic live in
//! `mofi_lib` so they can be shared with integration and unit tests.

fn main() {
    mofi_lib::run()
}
