//! Only explicit preview clicks or user-approved host fetches call these commands.
//! Never follow a redirect or give the WebView an unverified remote media URL.
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader, Limits};
use std::{io::Cursor, net::SocketAddr, time::Duration};

const MAX_AVATAR_BYTES: usize = 1024 * 1024;
const MAX_PREVIEW_BYTES: usize = 2 * 1024 * 1024;
const MAX_HTML_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, serde::Serialize)]
pub struct LinkPreview {
    pub url: String,
    pub kind: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub site_name: Option<String>,
    pub thumbnail_data: Option<String>,
}

fn public_address(addr: &SocketAddr) -> bool {
    let std::net::IpAddr::V4(ip) = addr.ip() else {
        return false;
    };
    let [a, b, c, _] = ip.octets();
    !super::is_local_host(&ip.to_string())
        && !ip.is_documentation()
        && a != 0
        && a < 224
        && !matches!((a, b, c), (192, 0, 0) | (192, 88, 99) | (198, 18..=19, _))
}

fn thumbnail_sized(data: Vec<u8>, max_w: u32, max_h: u32) -> Option<String> {
    let mut reader = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .ok()?;
    if !matches!(reader.format(), Some(ImageFormat::Png | ImageFormat::Jpeg)) {
        return None;
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(2048);
    limits.max_image_height = Some(2048);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?.thumbnail(max_w, max_h);
    let mut out = Cursor::new(Vec::new());
    image.write_to(&mut out, ImageFormat::Png).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(out.into_inner())
    ))
}

fn thumbnail(data: Vec<u8>) -> Option<String> {
    thumbnail_sized(data, 96, 96)
}

const PREVIEW_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async fn download_limited(url: &str, max_bytes: usize, max_url_len: usize) -> Option<(String, Vec<u8>)> {
    if url.len() > max_url_len {
        return None;
    }
    let parsed = reqwest::Url::parse(url).ok()?;
    let host = parsed.domain()?;
    if parsed.scheme() != "https"
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || !host.contains('.')
        || super::is_local_host(host)
    {
        return None;
    }
    let addresses: Vec<_> = tokio::net::lookup_host((host, 443))
        .await
        .ok()?
        .filter(SocketAddr::is_ipv4)
        .collect();
    if addresses.is_empty() || !addresses.iter().all(public_address) {
        return None;
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .https_only(true)
        .user_agent(PREVIEW_USER_AGENT)
        .redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(host, &addresses)
        .build()
        .ok()?;
    let mut response = client.get(parsed).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let ctype = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let cap = if ctype.starts_with("text/") { max_bytes.min(MAX_HTML_BYTES) } else { max_bytes };
    if response.content_length().is_some_and(|s| s > cap as u64) {
        return None;
    }
    if ctype.starts_with("video/") || ctype.starts_with("audio/") {
        return Some((ctype, Vec::new()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > cap {
            if ctype.starts_with("text/") {
                let take = cap.saturating_sub(bytes.len());
                bytes.extend_from_slice(&chunk[..take]);
                break;
            }
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some((ctype, bytes))
}

#[tauri::command]
pub async fn fetch_avatar(url: String) -> Result<String, ()> {
    let (_, bytes) = tokio::time::timeout(Duration::from_secs(8), download_limited(&url, MAX_AVATAR_BYTES, 350))
        .await
        .map_err(|_| ())?
        .ok_or(())?;
    tokio::task::spawn_blocking(move || thumbnail(bytes))
        .await
        .map_err(|_| ())?
        .ok_or(())
}

fn youtube_video_id(raw_url: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(raw_url).ok()?;
    let host = parsed.domain()?.to_ascii_lowercase();
    let id = if host == "youtu.be" || host.ends_with(".youtu.be") {
        parsed.path_segments()?.next()?.to_string()
    } else if host == "youtube.com" || host == "www.youtube.com" || host == "m.youtube.com" {
        if let Some(v) = parsed.query_pairs().find(|(k, _)| k == "v").map(|(_, v)| v.into_owned()) {
            v
        } else {
            let mut segs = parsed.path_segments()?;
            let first = segs.next()?;
            if first == "shorts" || first == "embed" || first == "live" {
                segs.next()?.to_string()
            } else {
                return None;
            }
        }
    } else {
        return None;
    };
    if !id.is_empty() && id.len() <= 24 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')) {
        Some(id)
    } else {
        None
    }
}

fn decode_numeric_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(idx) = rest.find("&#") {
        out.push_str(&rest[..idx]);
        let after = &rest[idx + 2..];
        if let Some(semi) = after.find(';') {
            let code = &after[..semi];
            let parsed = if let Some(hex) = code.strip_prefix('x').or_else(|| code.strip_prefix('X')) {
                (!hex.is_empty() && hex.len() <= 6)
                    .then(|| u32::from_str_radix(hex, 16).ok())
                    .flatten()
            } else {
                (!code.is_empty() && code.len() <= 7)
                    .then(|| code.parse::<u32>().ok())
                    .flatten()
            };
            if let Some(ch) = parsed.and_then(char::from_u32).filter(|c| !c.is_control()) {
                out.push(ch);
                rest = &after[semi + 1..];
                continue;
            }
        }
        out.push_str("&#");
        rest = after;
    }
    out.push_str(rest);
    out
}

fn decode_entities(s: &str) -> String {
    decode_numeric_entities(s)
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .trim()
        .to_string()
}

fn extract_meta(html: &str, key: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("<meta") {
        let start = pos + rel;
        let end = html[start..].find('>').map(|e| start + e + 1)?;
        let tag = &html[start..end];
        let tag_l = &lower[start..end];
        let prop_match = tag_l.contains(&format!("property=\"{key}\""))
            || tag_l.contains(&format!("property='{key}'"))
            || tag_l.contains(&format!("name=\"{key}\""))
            || tag_l.contains(&format!("name='{key}'"));
        if prop_match {
            if let Some(cidx) = tag_l.find("content=") {
                let rest = &tag[cidx + 8..];
                let val = if let Some(after) = rest.strip_prefix('"') {
                    after.split('"').next()
                } else if let Some(after) = rest.strip_prefix('\'') {
                    after.split('\'').next()
                } else {
                    None
                };
                if let Some(v) = val.map(decode_entities).filter(|v| !v.is_empty()) {
                    return Some(v.chars().take(240).collect());
                }
            }
        }
        pos = end;
    }
    None
}

fn extract_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let s = lower.find("<title")?;
    let open_end = html[s..].find('>')? + s + 1;
    let close = lower[open_end..].find("</title>")? + open_end;
    let text = decode_entities(&html[open_end..close]);
    (!text.is_empty()).then(|| text.chars().take(180).collect())
}

/// True when `image` lies on the host of `page`, or one of the two is a subdomain of the other. The
/// user agreed to contact that site only, so a page cannot send Ferric to any other host.
fn same_site(page: &str, image: &str) -> bool {
    let host = |url: &str| {
        let host = reqwest::Url::parse(url).ok()?.domain()?.to_ascii_lowercase();
        Some(host.strip_prefix("www.").unwrap_or(&host).to_string())
    };
    let (Some(page), Some(image)) = (host(page), host(image)) else { return false };
    page == image || image.ends_with(&format!(".{page}")) || page.ends_with(&format!(".{image}"))
}

#[tauri::command]
pub async fn fetch_link_preview(url: String) -> Result<LinkPreview, String> {
    if let Some(yt_id) = youtube_video_id(&url) {
        let thumb_url = format!("https://i.ytimg.com/vi/{yt_id}/hqdefault.jpg");
        let thumb = match tokio::time::timeout(Duration::from_secs(6), download_limited(&thumb_url, MAX_PREVIEW_BYTES, 350)).await {
            Ok(Some((_, bytes))) => tokio::task::spawn_blocking(move || thumbnail_sized(bytes, 420, 280)).await.ok().flatten(),
            _ => None,
        };
        let page_title = match tokio::time::timeout(Duration::from_secs(6), download_limited(&url, MAX_HTML_BYTES, 1024)).await {
            Ok(Some((ct, bytes))) if ct.contains("html") => {
                let html = String::from_utf8_lossy(&bytes);
                extract_meta(&html, "og:title").or_else(|| extract_title(&html))
            }
            _ => None,
        };
        return Ok(LinkPreview {
            url,
            kind: "youtube".into(),
            title: page_title.or_else(|| Some(format!("YouTube ({yt_id})"))),
            description: None,
            site_name: Some("YouTube".into()),
            thumbnail_data: thumb,
        });
    }

    let (ctype, bytes) = tokio::time::timeout(Duration::from_secs(8), download_limited(&url, MAX_PREVIEW_BYTES, 1024))
        .await
        .map_err(|_| "Preview timed out".to_string())?
        .ok_or_else(|| "Preview unavailable".to_string())?;

    if ctype.starts_with("video/") {
        return Ok(LinkPreview {
            url,
            kind: "video".into(),
            title: None,
            description: None,
            site_name: None,
            thumbnail_data: None,
        });
    }

    if ctype.starts_with("image/") {
        let thumb = tokio::task::spawn_blocking(move || thumbnail_sized(bytes, 420, 280))
            .await
            .map_err(|_| "Decode failed".to_string())?
            .ok_or_else(|| "Unsupported image format".to_string())?;
        return Ok(LinkPreview {
            url,
            kind: "image".into(),
            title: None,
            description: None,
            site_name: None,
            thumbnail_data: Some(thumb),
        });
    }

    if ctype.contains("html") {
        let html = String::from_utf8_lossy(&bytes).into_owned();
        let title = extract_meta(&html, "og:title").or_else(|| extract_title(&html));
        let description = extract_meta(&html, "og:description").or_else(|| extract_meta(&html, "description"));
        let site_name = extract_meta(&html, "og:site_name");
        let og_image = extract_meta(&html, "og:image");
        let thumb = match og_image {
            Some(img_url) if same_site(&url, &img_url) => {
                match tokio::time::timeout(Duration::from_secs(6), download_limited(&img_url, MAX_PREVIEW_BYTES, 1024)).await {
                    Ok(Some((_, img_bytes))) => {
                        tokio::task::spawn_blocking(move || thumbnail_sized(img_bytes, 420, 280)).await.ok().flatten()
                    }
                    _ => None,
                }
            }
            _ => None,
        };
        if title.is_none() && description.is_none() && thumb.is_none() {
            return Err("No preview metadata".into());
        }
        return Ok(LinkPreview {
            url,
            kind: "link".into(),
            title,
            description,
            site_name,
            thumbnail_data: thumb,
        });
    }

    Err("Unsupported preview content".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_preview_image_comes_from_the_page_site_only() {
        assert!(same_site("https://example.org/a", "https://example.org/pic.png"));
        assert!(same_site("https://www.example.org/a", "https://cdn.example.org/pic.png"));
        assert!(same_site("https://en.example.org/a", "https://example.org/pic.png"));
        assert!(!same_site("https://example.org/a", "https://tracker.test/pic.png"));
        assert!(!same_site("https://example.org/a", "https://badexample.org/pic.png"));
        assert!(!same_site("https://example.org/a", "/pic.png"));
    }

    #[test]
    fn avatar_images_are_bounded_and_reencoded() {
        for addr in [
            "127.0.0.1:443",
            "10.0.0.1:443",
            "169.254.169.254:443",
            "100.64.1.1:443",
            "[::1]:443",
        ] {
            assert!(!public_address(&addr.parse().unwrap()));
        }
        assert!(thumbnail(b"<svg/>".to_vec()).is_none());
        for width in [128, 2049] {
            let mut out = Cursor::new(Vec::new());
            image::DynamicImage::new_rgb8(width, 32)
                .write_to(&mut out, ImageFormat::Png)
                .unwrap();
            let result = thumbnail(out.into_inner());
            assert_eq!(result.is_some(), width == 128);
        }
        assert_eq!(
            decode_entities("sheriff&#039;s &amp; &quot;cops&quot; &#x27;89&#x27; &apos;ok&apos;"),
            "sheriff's & \"cops\" '89' 'ok'"
        );
    }
}
