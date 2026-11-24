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

    // CLI đo tìm kiếm: `coopnote.exe --search <db> <query>`
    if let Some(pos) = args.iter().position(|a| a == "--search") {
        let db = args.get(pos + 1).cloned().unwrap_or_default();
        let q = args.get(pos + 2).cloned().unwrap_or_default();
        if db.is_empty() || q.is_empty() {
            eprintln!("dùng: coopnote --search <db-path> <query>");
            std::process::exit(2);
        }
        match coopnote_lib::commands::search_report(std::path::Path::new(&db), &q) {
            Ok(n) => {
                println!("hits={n}");
                std::process::exit(0);
            }
            Err(err) => {
                eprintln!("search thất bại: {err}");
                std::process::exit(1);
            }
        }
    }

    coopnote_lib::run();
}
