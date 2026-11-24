// Ẩn console trên Windows ở bản release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // CLI tiện cho debug/CI: `coopnote.exe --index-report <vault> <db-path>`
    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--index-report") {
        let vault = args.get(pos + 1).cloned().unwrap_or_default();
        let db = args.get(pos + 2).cloned().unwrap_or_default();
        if vault.is_empty() || db.is_empty() {
            eprintln!("dùng: coopnote --index-report <vault> <db-path>");
            std::process::exit(2);
        }

        match coopnote_lib::commands::index_report(&vault, std::path::Path::new(&db)) {
            Ok(stats) => {
                println!(
                    "scanned={} added={} updated={} removed={}",
                    stats.scanned, stats.added, stats.updated, stats.removed
                );
                std::process::exit(0);
            }
            Err(err) => {
                eprintln!("index thất bại: {err}");
                std::process::exit(1);
            }
        }
    }

    coopnote_lib::run();
}
