//! Guard cho CSP của app Tauri.
//!
//! Trên Windows/Android, `convertFileSrc` trả `http://asset.localhost/<path>`
//! (`https://` nếu webview bật HTTPS scheme) chứ không phải `asset://`.
//! Tauri chỉ chèn nonce/hash cho script-src/style-src, **không** tự thêm origin
//! asset vào `img-src`, nên thiếu token này thì WebView2 chặn mọi ảnh trong
//! vault (ảnh hiện thành icon vỡ) dù `assetProtocol.enable = true` và scope đúng.
//!
//! Lỗi thật đã gặp: note có `![[ảnh.png]]` → app resolve được file nhưng ảnh
//! không hiện. Nguyên nhân là thiếu `asset.localhost` trong `img-src`.

const CONF: &str = include_str!("../../tauri.conf.json");

fn config() -> serde_json::Value {
    serde_json::from_str(CONF).expect("tauri.conf.json phải là JSON hợp lệ")
}

/// `img-src` phải cho phép origin asset của Windows/Android.
#[test]
fn csp_img_src_allows_asset_localhost() {
    let cfg = config();
    let csp = cfg["app"]["security"]["csp"]
        .as_str()
        .expect("app.security.csp phải là chuỗi policy");

    let img_src = csp
        .split(';')
        .map(str::trim)
        .find(|directive| directive.starts_with("img-src"))
        .expect("CSP phải có directive img-src");

    assert!(
        img_src.contains("asset:"),
        "img-src phải có `asset:` (macOS/Linux/iOS): {img_src}"
    );
    assert!(
        img_src.contains("asset.localhost"),
        "img-src phải có `http://asset.localhost` (Windows/Android), \
         nếu không mọi ảnh trong vault bị CSP chặn: {img_src}"
    );
}

/// Asset protocol phải bật, nếu không `convertFileSrc` trả URL không phục vụ được.
#[test]
fn asset_protocol_is_enabled() {
    let cfg = config();
    assert_eq!(
        cfg["app"]["security"]["assetProtocol"]["enable"],
        serde_json::Value::Bool(true),
        "app.security.assetProtocol.enable phải là true để hiển thị ảnh trong vault"
    );
}
